import { FastifyInstance } from 'fastify';
import { errorResponse, messageResponse, refreshSessionResponse } from '../../utils/openapi';
import * as authController from './auth.controller';
import {
  forgotPasswordRateLimit,
  loginRateLimit,
  refreshRateLimit,
  registerRateLimit,
  resetPasswordRateLimit,
  verifyOtpRateLimit,
} from './authRateLimit';

export default async function authRoutes(fastify: FastifyInstance) {
  const userResponse = {
    type: 'object',
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      email: { type: 'string' },
      currency: { type: 'string' },
      createdAt: { type: 'string' },
      updatedAt: { type: 'string' },
    },
    required: ['id', 'name', 'email', 'currency', 'createdAt', 'updatedAt'],
  };

  const authResponse = {
    type: 'object',
    properties: {
      accessToken: { type: 'string' },
      user: userResponse,
    },
    required: ['accessToken', 'user'],
  };

  const registerResponse = {
    type: 'object',
    properties: {
      requiresVerification: { type: 'boolean' },
      email: { type: 'string' },
      message: { type: 'string' },
    },
    required: ['requiresVerification', 'email', 'message'],
  };

  fastify.post('/register', {
    config: { rateLimit: registerRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Register a user (sends verification email)',
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 2 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
        },
        required: ['name', 'email', 'password'],
      },
      response: { 201: registerResponse, 400: errorResponse, 409: errorResponse },
    },
    handler: authController.register,
  });

  const verifyEmailResponse = {
    type: 'object',
    properties: {
      accessToken: { type: 'string' },
      user: userResponse,
      message: { type: 'string' },
    },
    required: ['accessToken', 'user'],
  };

  fastify.post('/verify-email', {
    config: { rateLimit: verifyOtpRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Verify email address and activate account',
      body: {
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email' },
          otp: { type: 'string', minLength: 6, maxLength: 6 },
        },
        required: ['email', 'otp'],
      },
      response: { 200: verifyEmailResponse, 400: errorResponse },
    },
    handler: authController.verifyEmail,
  });

  fastify.post('/resend-verification', {
    config: { rateLimit: forgotPasswordRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Resend account activation code',
      body: {
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email' },
        },
        required: ['email'],
      },
      response: { 200: messageResponse, 400: errorResponse },
    },
    handler: authController.resendVerification,
  });

  fastify.post('/login', {
    config: { rateLimit: loginRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Login and create a refresh session',
      body: {
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
        },
        required: ['email', 'password'],
      },
      response: { 200: authResponse, 401: errorResponse },
    },
    handler: authController.login,
  });

  const googleAuthResponse = {
    type: 'object',
    properties: {
      accessToken: { type: 'string' },
      user: userResponse,
      isNewUser: { type: 'boolean' },
    },
    required: ['accessToken', 'user'],
  };

  fastify.post('/google', {
    config: { rateLimit: loginRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Authenticate with Google ID token',
      body: {
        type: 'object',
        properties: {
          idToken: { type: 'string', minLength: 1 },
        },
        required: ['idToken'],
      },
      response: { 200: googleAuthResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: authController.googleAuth,
  });

  fastify.post('/refresh', {
    config: { rateLimit: refreshRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Rotate refresh cookie and issue a new access token',
      response: {
        200: {
          type: 'object',
          properties: {
            accessToken: { type: 'string' },
          },
          required: ['accessToken'],
        },
        401: errorResponse,
      },
    },
    handler: authController.refresh,
  });

  fastify.post('/logout', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['Auth'],
      summary: 'Logout current session',
      security: [{ bearerAuth: [] }],
      response: { 200: messageResponse, 401: errorResponse },
    },
    handler: authController.logout,
  });

  fastify.post('/logout-all', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['Auth'],
      summary: 'Logout all sessions',
      security: [{ bearerAuth: [] }],
      response: { 200: messageResponse, 401: errorResponse },
    },
    handler: authController.logoutAll,
  });

  fastify.post('/logout-other', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['Auth'],
      summary: 'Logout other sessions',
      security: [{ bearerAuth: [] }],
      response: { 200: messageResponse, 401: errorResponse },
    },
    handler: authController.logoutOther,
  });


  fastify.get('/sessions', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['Auth'],
      summary: 'List active refresh sessions',
      security: [{ bearerAuth: [] }],
      response: {
        200: { type: 'array', items: refreshSessionResponse },
        401: errorResponse,
      },
    },
    handler: authController.listSessions,
  });

  fastify.post('/forgot-password', {
    config: { rateLimit: forgotPasswordRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Send password reset OTP',
      body: {
        type: 'object',
        properties: { email: { type: 'string', format: 'email' } },
        required: ['email'],
      },
      response: { 200: messageResponse, 400: errorResponse },
    },
    handler: authController.forgotPassword,
  });

  fastify.post('/verify-otp', {
    config: { rateLimit: verifyOtpRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Verify password reset OTP',
      body: {
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email' },
          otp: { type: 'string', minLength: 6, maxLength: 6 },
        },
        required: ['email', 'otp'],
      },
      response: {
        200: {
          type: 'object',
          properties: { resetToken: { type: 'string' } },
          required: ['resetToken'],
        },
        400: errorResponse,
      },
    },
    handler: authController.verifyOtp,
  });

  fastify.post('/reset-password', {
    config: { rateLimit: resetPasswordRateLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Reset password using reset token',
      body: {
        type: 'object',
        properties: {
          resetToken: { type: 'string' },
          newPassword: { type: 'string', minLength: 8 },
        },
        required: ['resetToken', 'newPassword'],
      },
      response: { 200: messageResponse, 400: errorResponse },
    },
    handler: authController.resetPassword,
  });
}
