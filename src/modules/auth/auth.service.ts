import { prisma } from '../../config/db';
import { redis } from '../../config/redis';
import { hashPassword, comparePassword } from '../../utils/hash';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../utils/jwt';
import { sendOTP, sendVerificationEmail } from '../../utils/email';
import { RegisterInput, LoginInput, ResetPasswordInput } from './auth.schema';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import crypto from 'crypto';
import { createAuditLog } from '../audit/audit.service';
import { hashOptional } from '../../utils/security';
import { AppError, badRequest, conflict, emailNotVerified, unauthorized } from '../../utils/errors';
import { defaultCategories } from '../categories/defaultCategories';

type SessionMetadata = {
  userAgent?: string | string[];
  ip?: string;
  requestId?: string;
};

const hashValue = (value: string) =>
  crypto.createHash('sha256').update(value).digest('hex');

const durationToMs = (value: string) => {
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;

  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === 's') return amount * 1000;
  if (unit === 'm') return amount * 60 * 1000;
  if (unit === 'h') return amount * 60 * 60 * 1000;
  return amount * 24 * 60 * 60 * 1000;
};

const getRefreshExpiry = () =>
  new Date(Date.now() + durationToMs(env.REFRESH_TOKEN_EXPIRES_IN));

const createSessionTokens = async (userId: string, metadata: SessionMetadata = {}) => {
  const expiresAt = getRefreshExpiry();
  const userAgentHash = hashOptional(metadata.userAgent) ?? null;
  const ipHash = hashOptional(metadata.ip) ?? null;

  const session = await prisma.refreshSession.create({
    data: {
      userId,
      tokenHash: `pending:${crypto.randomUUID()}`,
      familyId: crypto.randomUUID(),
      userAgentHash,
      ipHash,
      expiresAt,
    },
  });

  const accessToken = signAccessToken({ userId, sessionId: session.id });
  const refreshToken = signRefreshToken({ userId, sessionId: session.id });

  await prisma.refreshSession.update({
    where: { id: session.id },
    data: {
      tokenHash: hashValue(refreshToken),
      expiresAt,
      lastUsedAt: new Date(),
    },
  });

  return { accessToken, refreshToken };
};

const serializeUser = <T extends { password: string }>(user: T) => {
  const { password, ...userWithoutPassword } = user;
  return userWithoutPassword;
};

export const register = async (input: RegisterInput, metadata: SessionMetadata = {}) => {
  const existingUser = await prisma.user.findUnique({ where: { email: input.email } });
  if (existingUser) {
    if (existingUser.isEmailVerified === false) {
      // User registered previously but never verified their account. Resend verification code
      const otp = crypto.randomInt(100000, 1000000).toString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          emailVerificationCode: otp,
          emailVerificationExpiresAt: expiresAt,
        },
      });
      if (redis) {
        await redis.set(`verify_email:${input.email}`, otp, 'EX', 15 * 60);
        await redis.del(`verify_email_attempts:${input.email}`);
      }
      verifyEmailMemoryAttempts.delete(input.email);
      try {
        await sendVerificationEmail(input.email, otp, existingUser.name);
      } catch (err) {
        console.error('Failed to send verification email:', err);
      }
      return {
        requiresVerification: true,
        email: input.email,
        message: 'A verification code has been sent to your email to activate your account.',
      };
    }
    throw conflict('Email already in use');
  }

  const hashedPassword = await hashPassword(input.password);
  const otp = crypto.randomInt(100000, 1000000).toString();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name: input.name,
        email: input.email,
        password: hashedPassword,
        isEmailVerified: false,
        emailVerificationCode: otp,
        emailVerificationExpiresAt: expiresAt,
      },
    });

    await tx.category.createMany({
      data: defaultCategories.map((c) => ({
        ...c,
        userId: created.id,
        isDefault: true,
      })),
    });

    return created;
  });

  if (redis) {
    await redis.set(`verify_email:${input.email}`, otp, 'EX', 15 * 60);
    await redis.del(`verify_email_attempts:${input.email}`);
  }
  verifyEmailMemoryAttempts.delete(input.email);

  try {
    await sendVerificationEmail(input.email, otp, user.name);
  } catch (err) {
    console.error('Failed to send verification email:', err);
  }

  await createAuditLog({
    userId: user.id,
    action: 'AUTH_REGISTER',
    entityType: 'User',
    entityId: user.id,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });

  return {
    requiresVerification: true,
    email: user.email,
    message: 'Verification code sent to your email. Please verify to activate your account.',
  };
};

const VERIFY_EMAIL_MAX_ATTEMPTS = 5;
const VERIFY_EMAIL_TTL_MS = 15 * 60 * 1000;
const verifyEmailMemoryAttempts = new Map<string, { count: number; expiresAt: number }>();

const getVerifyEmailAttempts = async (email: string): Promise<number> => {
  if (redis) {
    const attemptsStr = await redis.get(`verify_email_attempts:${email}`);
    return attemptsStr ? parseInt(attemptsStr, 10) : 0;
  }
  const entry = verifyEmailMemoryAttempts.get(email);
  if (!entry || entry.expiresAt <= Date.now()) {
    verifyEmailMemoryAttempts.delete(email);
    return 0;
  }
  return entry.count;
};

const setVerifyEmailAttempts = async (email: string, count: number): Promise<void> => {
  if (redis) {
    await redis.set(`verify_email_attempts:${email}`, count.toString(), 'EX', 15 * 60);
    return;
  }
  verifyEmailMemoryAttempts.set(email, {
    count,
    expiresAt: Date.now() + VERIFY_EMAIL_TTL_MS,
  });
};

const clearVerifyEmailAttempts = async (email: string): Promise<void> => {
  if (redis) {
    await redis.del(`verify_email_attempts:${email}`);
  }
  verifyEmailMemoryAttempts.delete(email);
};

export const verifyEmail = async (email: string, otp: string, metadata: SessionMetadata = {}) => {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw badRequest('Invalid or expired verification code');

  if (user.isEmailVerified) {
    throw badRequest('Account is already verified. Please log in.');
  }

  const attempts = await getVerifyEmailAttempts(email);
  if (attempts >= VERIFY_EMAIL_MAX_ATTEMPTS) {
    if (redis) {
      await redis.del(`verify_email:${email}`);
    }
    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerificationCode: null,
        emailVerificationExpiresAt: null,
      },
    });
    throw badRequest('Too many failed verification attempts. Please request a new code.');
  }

  let isValid = false;
  if (redis) {
    const stored = await redis.get(`verify_email:${email}`);
    if (stored && stored === otp.trim()) {
      isValid = true;
      await redis.del(`verify_email:${email}`);
    }
  }

  if (!isValid && user.emailVerificationCode) {
    const notExpired = user.emailVerificationExpiresAt && user.emailVerificationExpiresAt > new Date();
    if (notExpired && user.emailVerificationCode === otp.trim()) {
      isValid = true;
    }
  }

  if (!isValid) {
    const newAttempts = attempts + 1;
    await setVerifyEmailAttempts(email, newAttempts);
    if (newAttempts >= VERIFY_EMAIL_MAX_ATTEMPTS) {
      if (redis) {
        await redis.del(`verify_email:${email}`);
      }
      await prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerificationCode: null,
          emailVerificationExpiresAt: null,
        },
      });
      throw badRequest('Too many failed verification attempts. Please request a new code.');
    }
    throw badRequest('Invalid or expired verification code');
  }

  await clearVerifyEmailAttempts(email);

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: {
      isEmailVerified: true,
      emailVerificationCode: null,
      emailVerificationExpiresAt: null,
    },
  });

  const tokens = await createSessionTokens(user.id, metadata);
  await createAuditLog({
    userId: user.id,
    action: 'AUTH_EMAIL_VERIFIED',
    entityType: 'User',
    entityId: user.id,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });

  return { ...tokens, user: serializeUser(updatedUser), message: 'Email verified successfully. Account activated!' };
};

export const resendVerificationEmail = async (email: string) => {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    return { message: 'If an account exists with this email, a verification code has been sent.' };
  }

  if (user.isEmailVerified) {
    throw badRequest('This account is already verified. Please log in.');
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerificationCode: otp,
      emailVerificationExpiresAt: expiresAt,
    },
  });

  if (redis) {
    await redis.set(`verify_email:${email}`, otp, 'EX', 15 * 60);
    await redis.del(`verify_email_attempts:${email}`);
  }
  verifyEmailMemoryAttempts.delete(email);

  try {
    await sendVerificationEmail(email, otp, user.name);
  } catch (err) {
    console.error('Failed to resend verification email:', err);
  }

  return { message: 'A new verification code has been sent to your email.' };
};

export const login = async (input: LoginInput, metadata: SessionMetadata = {}) => {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) throw unauthorized('Invalid credentials');

  const isValid = await comparePassword(input.password, user.password);
  if (!isValid) throw unauthorized('Invalid credentials');

  if (user.isEmailVerified === false) {
    try {
      await resendVerificationEmail(user.email);
    } catch {}
    throw emailNotVerified('Please verify your email address to activate your account. A new verification code has been sent to your inbox.');
  }

  const tokens = await createSessionTokens(user.id, metadata);
  await createAuditLog({
    userId: user.id,
    action: 'AUTH_LOGIN',
    entityType: 'RefreshSession',
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });

  return { ...tokens, user: serializeUser(user) };
};

export interface GoogleTokenPayload {
  iss?: string;
  sub?: string;
  aud?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
  exp?: string | number;
  error_description?: string;
}

export const loginWithGoogle = async (idToken: string, metadata: SessionMetadata = {}) => {
  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  if (!googleClientId) {
    throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Google authentication is not configured');
  }

  let payload: GoogleTokenPayload;

  try {
    const response = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken.trim())}`,
    );

    if (!response.ok) {
      const errorData = (await response.json().catch(() => ({}))) as { error_description?: string };
      throw unauthorized(errorData.error_description || 'Invalid or expired Google token');
    }

    payload = (await response.json()) as GoogleTokenPayload;
  } catch (err: unknown) {
    if (err instanceof Error && 'statusCode' in err) throw err;
    throw unauthorized('Could not verify Google token');
  }

  // Validate issuer
  const validIssuers = ['accounts.google.com', 'https://accounts.google.com'];
  if (!payload.iss || !validIssuers.includes(payload.iss)) {
    throw unauthorized('Invalid Google token issuer');
  }

  // Validate audience against configured Google client ID (fail-closed)
  if (payload.aud !== googleClientId) {
    throw unauthorized('Google client ID mismatch');
  }

  // Validate email and verification status
  if (!payload.email) {
    throw unauthorized('Google account has no associated email');
  }

  const isVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (!isVerified) {
    throw unauthorized('Google account email is not verified');
  }

  // Check token expiration
  if (payload.exp && Number(payload.exp) * 1000 < Date.now()) {
    throw unauthorized('Google token has expired');
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  let isNewUser = false;
  let user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

  if (!user) {
    isNewUser = true;
    const randomPassword = crypto.randomBytes(32).toString('hex');
    const hashedPassword = await hashPassword(randomPassword);
    const displayName = payload.name?.trim() || normalizedEmail.split('@')[0];

    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: displayName,
          email: normalizedEmail,
          password: hashedPassword,
          isEmailVerified: true,
        },
      });

      await tx.category.createMany({
        data: defaultCategories.map((c) => ({
          ...c,
          userId: created.id,
          isDefault: true,
        })),
      });

      return created;
    });
  }

  const tokens = await createSessionTokens(user.id, metadata);

  await createAuditLog({
    userId: user.id,
    action: isNewUser ? 'AUTH_GOOGLE_REGISTER' : 'AUTH_GOOGLE_LOGIN',
    entityType: 'User',
    entityId: user.id,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });

  return { ...tokens, user: serializeUser(user), isNewUser };
};

export const refresh = async (refreshToken: string, metadata: SessionMetadata = {}) => {
  const payload = verifyRefreshToken(refreshToken);
  if (!payload.sessionId) {
    throw unauthorized('Invalid refresh token');
  }

  const session = await prisma.refreshSession.findFirst({
    where: { id: payload.sessionId, userId: payload.userId },
  });

  if (!session) {
    throw unauthorized('Invalid refresh token');
  }

  if (session.revokedAt || session.expiresAt <= new Date()) {
    throw unauthorized('Invalid refresh token');
  }

  if (session.tokenHash !== hashValue(refreshToken)) {
    await prisma.refreshSession.updateMany({
      where: { familyId: session.familyId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokeReason: 'TOKEN_REUSE_DETECTED',
      },
    });
    throw unauthorized('Invalid refresh token');
  }

  const accessToken = signAccessToken({ userId: payload.userId, sessionId: session.id });
  const nextRefreshToken = signRefreshToken({ userId: payload.userId, sessionId: session.id });

  await prisma.refreshSession.update({
    where: { id: session.id },
    data: {
      tokenHash: hashValue(nextRefreshToken),
      expiresAt: getRefreshExpiry(),
      lastUsedAt: new Date(),
    },
  });
  await createAuditLog({
    userId: payload.userId,
    action: 'AUTH_REFRESH',
    entityType: 'RefreshSession',
    entityId: session.id,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });

  return { accessToken, refreshToken: nextRefreshToken };
};

export const logout = async (userId: string, sessionId?: string, metadata: SessionMetadata = {}) => {
  if (!sessionId) return logoutAll(userId);

  await prisma.refreshSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: {
      revokedAt: new Date(),
      revokeReason: 'LOGOUT',
    },
  });
  await createAuditLog({
    userId,
    action: 'AUTH_LOGOUT',
    entityType: 'RefreshSession',
    entityId: sessionId,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });
};

export const logoutAll = async (userId: string, metadata: SessionMetadata = {}) => {
  await prisma.refreshSession.updateMany({
    where: { userId, revokedAt: null },
    data: {
      revokedAt: new Date(),
      revokeReason: 'LOGOUT_ALL',
    },
  });
  await createAuditLog({
    userId,
    action: 'AUTH_LOGOUT_ALL',
    entityType: 'RefreshSession',
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });
};

export const logoutOther = async (userId: string, currentSessionId: string, metadata: SessionMetadata = {}) => {
  await prisma.refreshSession.updateMany({
    where: {
      userId,
      id: { not: currentSessionId },
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
      revokeReason: 'LOGOUT_OTHER',
    },
  });
  await createAuditLog({
    userId,
    action: 'AUTH_LOGOUT_OTHER',
    entityType: 'RefreshSession',
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });
};


export const listSessions = async (userId: string, currentSessionId?: string) => {
  const sessions = await prisma.refreshSession.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { lastUsedAt: 'desc' },
    select: {
      id: true,
      userAgentHash: true,
      ipHash: true,
      expiresAt: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });

  return sessions.map((session) => ({
    ...session,
    current: session.id === currentSessionId,
  }));
};

export const generateOtp = async (email: string, metadata: SessionMetadata = {}) => {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    // Return silently to prevent email enumeration
    return;
  }

  const otp = crypto.randomInt(100000, 1000000).toString();

  if (redis) {
    await redis.set(`otp:${email}`, otp, 'EX', 10 * 60); // 10 minutes
    await redis.del(`otp_attempts:${email}`);
  }

  await sendOTP(email, otp);
  await createAuditLog({
    userId: user.id,
    action: 'PASSWORD_RESET_REQUESTED',
    entityType: 'User',
    entityId: user.id,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });
};

export const verifyOtp = async (email: string, otp: string) => {
  if (!redis) throw badRequest('OTP verification requires Redis');

  const attemptsKey = `otp_attempts:${email}`;
  const attemptsStr = await redis.get(attemptsKey);
  const attempts = attemptsStr ? parseInt(attemptsStr, 10) : 0;

  if (attempts >= 5) {
    await redis.del(`otp:${email}`);
    throw badRequest('Too many failed OTP attempts. Please request a new code.');
  }

  const storedOtp = await redis.get(`otp:${email}`);
  if (!storedOtp || storedOtp !== otp) {
    const newAttempts = attempts + 1;
    await redis.set(attemptsKey, newAttempts.toString(), 'EX', 10 * 60);
    if (newAttempts >= 5) {
      await redis.del(`otp:${email}`);
      throw badRequest('Too many failed OTP attempts. Please request a new code.');
    }
    throw badRequest('Invalid or expired OTP');
  }

  // OTP verified, clear OTP and attempts
  await redis.del(`otp:${email}`);
  await redis.del(attemptsKey);

  // OTP verified, issue a short-lived single-use reset token
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw badRequest('User not found');

  const tokenId = crypto.randomUUID();
  const resetToken = jwt.sign(
    { userId: user.id, purpose: 'password_reset', jti: tokenId },
    env.ACCESS_TOKEN_SECRET,
    { algorithm: 'HS256', expiresIn: '10m' },
  );

  await redis.set(`reset_token:${tokenId}`, user.id, 'EX', 10 * 60);

  return { resetToken };
};

export const resetPassword = async (input: ResetPasswordInput, metadata: SessionMetadata = {}) => {
  let payload: { userId: string; purpose?: string; jti?: string };
  try {
    payload = jwt.verify(input.resetToken, env.ACCESS_TOKEN_SECRET, {
      algorithms: ['HS256'],
    }) as {
      userId: string;
      purpose?: string;
      jti?: string;
    };
  } catch {
    throw badRequest('Invalid or expired reset token');
  }

  if (payload.purpose !== 'password_reset') {
    throw badRequest('Invalid reset token purpose');
  }

  if (redis && payload.jti) {
    const valid = await redis.get(`reset_token:${payload.jti}`);
    if (!valid || valid !== payload.userId) {
      throw badRequest('Reset token has expired or already been used');
    }
    await redis.del(`reset_token:${payload.jti}`);
  }

  const hashedPassword = await hashPassword(input.newPassword);

  await prisma.user.update({
    where: { id: payload.userId },
    data: { password: hashedPassword },
  });

  await prisma.refreshSession.updateMany({
    where: { userId: payload.userId, revokedAt: null },
    data: {
      revokedAt: new Date(),
      revokeReason: 'PASSWORD_RESET',
    },
  });
  await createAuditLog({
    userId: payload.userId,
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'User',
    entityId: payload.userId,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
    requestId: metadata.requestId,
  });
};
