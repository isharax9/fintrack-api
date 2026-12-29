import jwt from 'jsonwebtoken';
import { env } from '../config/env';

export interface JwtPayload {
  userId: string;
  sessionId?: string;
  purpose?: string;
}

export const signAccessToken = (payload: JwtPayload): string => {
  return jwt.sign({ ...payload, purpose: 'access' }, env.ACCESS_TOKEN_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.ACCESS_TOKEN_EXPIRES_IN as any,
  });
};

export const signRefreshToken = (payload: JwtPayload): string => {
  return jwt.sign({ ...payload, purpose: 'refresh' }, env.REFRESH_TOKEN_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.REFRESH_TOKEN_EXPIRES_IN as any,
  });
};

export const verifyAccessToken = (token: string): JwtPayload => {
  return jwt.verify(token, env.ACCESS_TOKEN_SECRET, {
    algorithms: ['HS256'],
  }) as JwtPayload;
};

export const verifyRefreshToken = (token: string): JwtPayload => {
  return jwt.verify(token, env.REFRESH_TOKEN_SECRET, {
    algorithms: ['HS256'],
  }) as JwtPayload;
};
