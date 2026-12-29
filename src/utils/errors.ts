import { Prisma } from '@prisma/client';
import { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class AppError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'BAD_REQUEST', message, details);

export const unauthorized = (message = 'Unauthorized') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const forbidden = (message = 'Forbidden') =>
  new AppError(403, 'FORBIDDEN', message);

export const emailNotVerified = (message = 'Please verify your email address to activate your account.') =>
  new AppError(403, 'EMAIL_NOT_VERIFIED', message);

export const notFound = (message = 'Not found') =>
  new AppError(404, 'NOT_FOUND', message);

export const conflict = (message: string, details?: unknown) =>
  new AppError(409, 'CONFLICT', message, details);

const isFastifyValidationError = (
  error: unknown,
): error is FastifyError & { validation: unknown; validationContext?: string } =>
  typeof error === 'object' &&
  error !== null &&
  'validation' in error;

export const formatErrorResponse = (error: unknown, requestId?: string) => {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
        requestId,
      },
    };
  }

  if (error instanceof ZodError) {
    return {
      statusCode: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request data',
          details: error.issues,
        },
        requestId,
      },
    };
  }

  if (isFastifyValidationError(error)) {
    const context = error.validationContext ? ` ${error.validationContext}` : '';
    return {
      statusCode: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid request${context}`,
          details: error.validation,
        },
        requestId,
      },
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    const isProduction = process.env.NODE_ENV === 'production';
    return {
      statusCode: 409,
      body: {
        error: {
          code: 'UNIQUE_CONSTRAINT_VIOLATION',
          message: 'A record with these values already exists',
          ...(isProduction ? {} : { details: error.meta }),
        },
        requestId,
      },
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
    return {
      statusCode: 409,
      body: {
        error: {
          code: 'CONFLICT',
          message: 'Concurrent modification detected. Please retry.',
        },
        requestId,
      },
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
    return {
      statusCode: 503,
      body: {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database transaction timed out. Please retry.',
        },
        requestId,
      },
    };
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE' ||
      (error as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE' ||
      (error as { statusCode?: number }).statusCode === 413)
  ) {
    const message =
      typeof (error as { message?: unknown }).message === 'string' &&
      (error as { message: string }).message.trim().length > 0
        ? (error as { message: string }).message
        : 'Request payload exceeds maximum allowed size';
    return {
      statusCode: 413,
      body: {
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message,
        },
        requestId,
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Unexpected server error',
      },
      requestId,
    },
  };
};

export const errorHandler = async (
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const requestId = String(request.id);
  const response = formatErrorResponse(error, requestId);

  if (response.statusCode >= 500) {
    request.log.error({ err: error, requestId }, 'Unhandled request error');
  } else {
    request.log.warn({ err: error, requestId }, 'Request error');
  }

  return reply.code(response.statusCode).send(response.body);
};
