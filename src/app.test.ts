import { describe, expect, it } from 'vitest';

describe('app OpenAPI', () => {
  const buildTestApp = async () => {
    process.env.NODE_ENV = 'test';
    process.env.ACCESS_TOKEN_SECRET = 'test_access_secret';
    process.env.REFRESH_TOKEN_SECRET = 'test_refresh_secret';
    process.env.ACCESS_TOKEN_EXPIRES_IN = '15m';
    process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/test';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.RESEND_API_KEY = 're_test_key';

    const { buildApp } = await import('./app');
    const app = buildApp();
    await app.ready();
    return app;
  };

  it('serves an OpenAPI document', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'GET',
      url: '/openapi.json',
    });

    expect(response.statusCode).toBe(200);
    const spec = response.json();

    expect(spec).toMatchObject({
      openapi: expect.stringMatching(/^3\./),
      info: {
        title: 'FinTrack API',
      },
    });
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    const transactionsPath = spec.paths['/api/transactions'] ?? spec.paths['/api/transactions/'];
    expect(spec.paths['/api/auth/login'].post.tags).toContain('Auth');
    expect(transactionsPath.get.security).toEqual([{ bearerAuth: [] }]);

    await app.close();
  });

  it('documents every public API route with request and response contracts', async () => {
    const app = await buildTestApp();
    const response = await app.inject({ method: 'GET', url: '/openapi.json' });
    const spec = response.json();

    const path = (url: string) => spec.paths[url] ?? spec.paths[`${url}/`];
    const expectedRoutes = [
      ['/health', 'get'],
      ['/ready', 'get'],
      ['/api/auth/register', 'post'],
      ['/api/auth/login', 'post'],
      ['/api/auth/refresh', 'post'],
      ['/api/auth/logout', 'post'],
      ['/api/auth/logout-all', 'post'],
      ['/api/auth/sessions', 'get'],
      ['/api/auth/forgot-password', 'post'],
      ['/api/auth/verify-otp', 'post'],
      ['/api/auth/reset-password', 'post'],
      ['/api/user/me', 'get'],
      ['/api/user/me', 'put'],
      ['/api/user/me', 'delete'],
      ['/api/accounts', 'get'],
      ['/api/accounts', 'post'],
      ['/api/accounts/{id}', 'put'],
      ['/api/accounts/{id}', 'delete'],
      ['/api/categories', 'get'],
      ['/api/categories', 'post'],
      ['/api/categories/{id}', 'put'],
      ['/api/categories/{id}', 'delete'],
      ['/api/tags', 'get'],
      ['/api/tags', 'post'],
      ['/api/tags/{id}', 'put'],
      ['/api/tags/{id}', 'delete'],
      ['/api/transactions', 'get'],
      ['/api/transactions', 'post'],
      ['/api/transactions/{id}', 'get'],
      ['/api/transactions/{id}', 'put'],
      ['/api/transactions/{id}', 'delete'],
      ['/api/transfers', 'get'],
      ['/api/transfers', 'post'],
      ['/api/transfers/{id}', 'get'],
      ['/api/transfers/{id}/reverse', 'post'],
      ['/api/budget-goals', 'get'],
      ['/api/budget-goals', 'post'],
      ['/api/budget-goals/{id}', 'put'],
      ['/api/budget-goals/{id}', 'delete'],
      ['/api/reports/summary', 'get'],
      ['/api/reports/by-category', 'get'],
      ['/api/reports/category-flow', 'get'],
      ['/api/reports/trend', 'get'],
      ['/api/savings/bucket', 'get'],
      ['/api/savings/goals', 'get'],
      ['/api/savings/goals', 'post'],
      ['/api/savings/goals/{id}', 'put'],
      ['/api/savings/goals/{id}/allocate', 'post'],
      ['/api/savings/goals/{id}', 'delete'],
      ['/api/exports/transactions/pdf', 'get'],
      ['/api/exports/reports/pdf', 'get'],
      ['/api/recurring', 'get'],
      ['/api/recurring', 'post'],
      ['/api/recurring/{id}', 'get'],
      ['/api/recurring/{id}', 'put'],
      ['/api/recurring/{id}', 'delete'],
      ['/api/audit', 'get'],
      ['/api/transactions/scan-bill', 'post'],
      ['/api/loans', 'get'],
      ['/api/loans', 'post'],
      ['/api/loans/{id}', 'get'],
      ['/api/loans/{id}/schedule', 'get'],
      ['/api/loans/{id}', 'put'],
      ['/api/loans/{id}/payments', 'post'],
      ['/api/loans/{id}', 'delete'],
      ['/api/fixed-deposits', 'get'],
      ['/api/fixed-deposits', 'post'],
      ['/api/fixed-deposits/{id}', 'get'],
      ['/api/fixed-deposits/{id}', 'put'],
      ['/api/fixed-deposits/{id}/withdraw', 'post'],
      ['/api/fixed-deposits/{id}', 'delete'],
      ['/api/sms-audit/ingest', 'post'],
      ['/api/sms-audit/ingest-batch', 'post'],
      ['/api/sms-audit', 'get'],
      ['/api/sms-audit/counts', 'get'],
      ['/api/sms-audit/{id}', 'get'],
      ['/api/sms-audit/{id}', 'put'],
      ['/api/sms-audit/{id}/approve', 'post'],
      ['/api/sms-audit/{id}/reject', 'post'],
      ['/api/sms-audit/{id}', 'delete'],
      ['/api/sync/bootstrap', 'get'],
    ] as const;

    for (const [url, method] of expectedRoutes) {
      const operation = path(url)?.[method];
      expect(operation, `${method.toUpperCase()} ${url}`).toBeTruthy();
      expect(operation.responses, `${method.toUpperCase()} ${url} responses`).toBeTruthy();
      if (!url.startsWith('/health') && !url.startsWith('/ready') && !url.startsWith('/api/auth')) {
        expect(operation.security, `${method.toUpperCase()} ${url} security`).toEqual([{ bearerAuth: [] }]);
      }
    }

    expect(path('/api/accounts').post.requestBody.content['application/json'].schema.required).toEqual(['name', 'type']);
    expect(path('/api/transactions').get.parameters.map((param: { name: string }) => param.name)).toEqual(
      expect.arrayContaining(['search', 'type', 'categoryId', 'accountId', 'tagId', 'from', 'to', 'page', 'limit']),
    );
    expect(path('/api/exports/transactions/pdf').get.parameters.map((param: { name: string }) => param.name)).toEqual(
      expect.arrayContaining(['search', 'type', 'categoryId', 'accountId', 'tagId', 'from', 'to']),
    );
    expect(path('/api/transactions').get.responses['200'].content['application/json'].schema.properties).toHaveProperty('data');
    expect(path('/ready').get.responses).toHaveProperty('503');

    await app.close();
  });

  it('serves liveness without checking external dependencies', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'contract-test-request' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ok',
      requestId: 'contract-test-request',
    });

    await app.close();
  });

  it('allows credentialed localhost browser CORS preflight requests', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/user/me',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization,content-type',
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-methods']).toContain('GET');
    expect(response.headers['access-control-allow-headers']).toContain('authorization');

    await app.close();
  });

  it('allows onboarding profile update CORS preflight requests', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/user/me',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'authorization,content-type',
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-methods']).toContain('PUT');
    expect(response.headers['access-control-allow-headers']).toContain('authorization');

    await app.close();
  });

  it('allows production login CORS preflight requests', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/login',
      headers: {
        origin: 'https://fintrack.helasoft.tech',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('https://fintrack.helasoft.tech');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toContain('content-type');

    await app.close();
  });

  it('returns forbidden instead of an internal error for disallowed CORS origins', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/login',
      headers: {
        origin: 'https://malicious.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      error: {
        code: 'FORBIDDEN',
        message: 'Origin not allowed by CORS',
      },
    });

    await app.close();
  });

  it('includes CORS headers on protected API responses', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/user/me',
      headers: {
        origin: 'http://localhost:3000',
        authorization: 'Bearer invalid-token',
      },
    });

    expect(response.statusCode).toBe(401);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');

    await app.close();
  });

  it('rejects a password_reset JWT when presented as a Bearer access token on /api/user/me', async () => {
    const app = await buildTestApp();
    const jwt = await import('jsonwebtoken');
    const resetToken = jwt.default.sign(
      { userId: 'user_1', purpose: 'password_reset', jti: 'reset-jti-1' },
      process.env.ACCESS_TOKEN_SECRET!,
      { algorithm: 'HS256', expiresIn: '10m' },
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/user/me',
      headers: {
        authorization: `Bearer ${resetToken}`,
      },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Unauthorized',
      },
    });

    await app.close();
  });

  it('compresses responses above 1KB and supports ETag / 304 Not Modified', async () => {
    const app = await buildTestApp();

    const first = await app.inject({
      method: 'GET',
      url: '/openapi.json',
      headers: {
        'accept-encoding': 'gzip',
      },
    });

    expect(first.statusCode).toBe(200);
    expect(first.headers['content-encoding']).toBe('gzip');
    expect(first.headers.etag).toMatch(/^W\/".+"$/);

    const conditional = await app.inject({
      method: 'GET',
      url: '/openapi.json',
      headers: {
        'accept-encoding': 'gzip',
        'if-none-match': String(first.headers.etag),
      },
    });

    expect(conditional.statusCode).toBe(304);

    await app.close();
  });
});
