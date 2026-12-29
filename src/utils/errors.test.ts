import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { badRequest, formatErrorResponse } from './errors';
import { z } from 'zod';

describe('error formatting', () => {
  it('formats app errors with code and request id', () => {
    const result = formatErrorResponse(badRequest('Invalid amount'), 'req-1');

    expect(result).toEqual({
      statusCode: 400,
      body: {
        error: {
          code: 'BAD_REQUEST',
          message: 'Invalid amount',
          details: undefined,
        },
        requestId: 'req-1',
      },
    });
  });

  it('formats zod validation errors consistently', () => {
    const parsed = z.object({ amount: z.number().positive() }).safeParse({ amount: -1 });
    if (parsed.success) throw new Error('Expected validation failure');

    const result = formatErrorResponse(parsed.error, 'req-2');

    expect(result.statusCode).toBe(400);
    expect(result.body.error.code).toBe('VALIDATION_ERROR');
    expect(result.body.requestId).toBe('req-2');
  });

  it('formats fastify validation errors consistently', () => {
    const result = formatErrorResponse(
      {
        validation: [{ instancePath: '/amount', message: 'must be number' }],
        validationContext: 'body',
      },
      'req-3',
    );

    expect(result).toEqual({
      statusCode: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request body',
          details: [{ instancePath: '/amount', message: 'must be number' }],
        },
        requestId: 'req-3',
      },
    });
  });

  it('maps Prisma P2028 transaction timeout to 503 and P2034 write conflict to 409', () => {
    const p2028 = new Prisma.PrismaClientKnownRequestError('Transaction already closed', {
      code: 'P2028',
      clientVersion: '5.22.0',
    });
    const timeoutRes = formatErrorResponse(p2028, 'req-4');
    expect(timeoutRes.statusCode).toBe(503);
    expect(timeoutRes.body.error.code).toBe('SERVICE_UNAVAILABLE');

    const p2034 = new Prisma.PrismaClientKnownRequestError('Write conflict', {
      code: 'P2034',
      clientVersion: '5.22.0',
    });
    const conflictRes = formatErrorResponse(p2034, 'req-5');
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.body.error.code).toBe('CONFLICT');
  });

  it('omits Prisma P2002 metadata in production to prevent schema leakage', () => {
    const previousEnv = process.env.NODE_ENV;
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '5.22.0',
      meta: { target: ['email'] },
    });

    try {
      process.env.NODE_ENV = 'production';
      const prodRes = formatErrorResponse(p2002, 'req-prod');
      expect(prodRes.statusCode).toBe(409);
      expect(prodRes.body.error.code).toBe('UNIQUE_CONSTRAINT_VIOLATION');
      expect(prodRes.body.error).not.toHaveProperty('details');

      process.env.NODE_ENV = 'test';
      const devRes = formatErrorResponse(p2002, 'req-dev');
      expect(devRes.statusCode).toBe(409);
      expect(devRes.body.error.details).toEqual({ target: ['email'] });
    } finally {
      process.env.NODE_ENV = previousEnv;
    }
  });
});
