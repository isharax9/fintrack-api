import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../middleware/authenticate';
import { conflict, errorHandler } from '../../utils/errors';
import loansRoutes from './loans.routes';

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  listLoans: vi.fn(),
  createLoan: vi.fn(),
  getLoan: vi.fn(),
  getLoanSchedule: vi.fn(),
  updateLoan: vi.fn(),
  recordLoanPayment: vi.fn(),
  deleteLoan: vi.fn(),
}));

vi.mock('../../utils/jwt', () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));

vi.mock('./loans.service', () => ({
  listLoans: mocks.listLoans,
  createLoan: mocks.createLoan,
  getLoan: mocks.getLoan,
  getLoanSchedule: mocks.getLoanSchedule,
  updateLoan: mocks.updateLoan,
  recordLoanPayment: mocks.recordLoanPayment,
  deleteLoan: mocks.deleteLoan,
}));

const validCuid = 'c123456789012345678901234';

const buildTestApp = async () => {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  app.decorate('authenticate', authenticate);
  app.register(loansRoutes, { prefix: '/api/loans' });
  await app.ready();
  return app;
};

describe('loans routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockReturnValue({ userId: 'user_1', sessionId: 'session_1' });
  });

  it('requires authentication', async () => {
    const app = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/api/loans' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('creates a loan and returns 201', async () => {
    const app = await buildTestApp();
    const now = new Date().toISOString();
    mocks.createLoan.mockResolvedValue({
      id: validCuid,
      userId: 'user_1',
      accountId: null,
      name: 'Car Loan',
      counterparty: 'HNB',
      type: 'BORROWED',
      principalAmount: 100000,
      outstandingBalance: 100000,
      interestRateAnnual: 12,
      interestType: 'REDUCING',
      tenureMonths: 12,
      emiAmount: 8884.88,
      startDate: now,
      nextDueDate: now,
      status: 'ACTIVE',
      notes: null,
      createdAt: now,
      updatedAt: now,
      payments: [],
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/loans',
      headers: { authorization: 'Bearer token' },
      payload: {
        name: 'Car Loan',
        counterparty: 'HNB',
        principalAmount: 100000,
        interestRateAnnual: 12,
        tenureMonths: 12,
        startDate: '2026-06-01',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ id: validCuid, name: 'Car Loan', emiAmount: 8884.88 });
    await app.close();
  });

  it('returns 409 when recording payment on paid off loan', async () => {
    const app = await buildTestApp();
    mocks.recordLoanPayment.mockRejectedValue(conflict('Loan already paid off'));

    const res = await app.inject({
      method: 'POST',
      url: `/api/loans/${validCuid}/payments`,
      headers: { authorization: 'Bearer token' },
      payload: { amount: 5000 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    await app.close();
  });

  it('returns amortization schedule', async () => {
    const app = await buildTestApp();
    mocks.getLoanSchedule.mockResolvedValue({
      loanId: validCuid,
      emiAmount: 8884.88,
      interestType: 'REDUCING',
      schedule: [
        {
          installmentNumber: 1,
          dueDate: '2026-07-01T00:00:00.000Z',
          emiAmount: 8884.88,
          principalComponent: 7884.88,
          interestComponent: 1000,
          remainingBalance: 92115.12,
          isPaid: false,
        },
      ],
    });

    const res = await app.inject({
      method: 'GET',
      url: `/api/loans/${validCuid}/schedule`,
      headers: { authorization: 'Bearer token' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().schedule).toHaveLength(1);
    await app.close();
  });
});
