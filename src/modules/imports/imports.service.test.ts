import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    account: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    category: {
      findMany: vi.fn(),
    },
    tag: {
      findMany: vi.fn(),
    },
    transaction: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    notification: {
      create: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  createAuditLog: vi.fn(),
}));

vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));
vi.mock('../audit/audit.service', () => ({ createAuditLog: mocks.createAuditLog }));

describe('imports service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (callback) => callback(mocks.prisma));
    mocks.prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'User' });
    mocks.prisma.account.findMany.mockResolvedValue([
      { id: 'account_1', name: 'Checking' },
    ]);
    mocks.prisma.category.findMany.mockResolvedValue([
      { id: 'category_1', name: 'Food' },
      { id: 'category_2', name: 'Income' },
    ]);
    mocks.prisma.tag.findMany.mockResolvedValue([
      { id: 'tag_1', name: 'Groceries' },
    ]);
    mocks.prisma.transaction.findMany.mockResolvedValue([]);
    mocks.prisma.transaction.create.mockImplementation(async ({ data }) => ({
      id: `transaction_${data.title}`,
      accountId: data.account?.connect?.id || null,
      categoryId: data.category.connect.id,
      amount: data.amount,
      type: data.type,
    }));
    mocks.prisma.notification.create.mockResolvedValue({ id: 'notification_1' });
  });

  it('previews valid rows and reports row-level validation errors without writing', async () => {
    const importsService = await import('./imports.service');
    const csv = [
      'date,title,amount,type,account,category,notes,tags',
      '2026-06-01,Groceries,42.50,EXPENSE,Checking,Food,Weekly shop,Groceries',
      'bad-date,,nope,OTHER,Missing,Unknown,,MissingTag',
    ].join('\n');

    const result = await importsService.importTransactionsCsv('user_1', csv, true, { requestId: 'req_1' });

    expect(result).toMatchObject({
      dryRun: true,
      totalRows: 2,
      validRows: 1,
      errorRows: 1,
      duplicateRows: 0,
      importedRows: 0,
    });
    expect(result.rows[0]).toMatchObject({
      rowNumber: 2,
      status: 'valid',
      data: {
        title: 'Groceries',
        amount: 42.5,
        type: 'EXPENSE',
        accountId: 'account_1',
        categoryId: 'category_1',
        tagIds: ['tag_1'],
      },
    });
    expect(result.rows[1].status).toBe('error');
    expect(result.rows[1].errors).toEqual(expect.arrayContaining([
      'Title is required',
      'Amount must be a positive number',
      'Type must be INCOME or EXPENSE',
      'Date must be a valid ISO date or YYYY-MM-DD value',
      'Category must match a user-owned category id or name',
      'Account must match a user-owned account id or name',
      'Tag "MissingTag" must match a user-owned tag id or name',
    ]));
    expect(mocks.prisma.transaction.create).not.toHaveBeenCalled();
  });

  it('imports non-duplicate rows, skips duplicates, updates balances, and audits the import', async () => {
    const importsService = await import('./imports.service');
    const csv = [
      'date,title,amount,type,account,category,notes,tags',
      '2026-06-01,Groceries,42.50,EXPENSE,Checking,Food,Weekly shop,Groceries',
      '2026-06-02,Paycheck,1000,INCOME,Checking,Income,,',
      '2026-06-02,Paycheck,1000,INCOME,Checking,Income,,',
    ].join('\n');

    const result = await importsService.importTransactionsCsv('user_1', csv, false, { requestId: 'req_1' });

    expect(result).toMatchObject({
      dryRun: false,
      totalRows: 3,
      validRows: 1,
      errorRows: 0,
      duplicateRows: 2,
      importedRows: 1,
      skippedRows: 2,
    });
    expect(mocks.prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.transaction.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        title: 'Groceries',
        amount: 42.5,
        type: 'EXPENSE',
      }),
    }));
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'account_1' },
      data: { balance: { increment: -42.5 } },
    });
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'IMPORT_TRANSACTIONS_CSV',
        entityType: 'Import',
        metadata: expect.objectContaining({ importedRows: 1, skippedRows: 2, totalRows: 3 }),
      }),
      mocks.prisma,
    );
    expect(mocks.prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user_1',
        type: 'IMPORT_COMPLETE',
        title: 'CSV import completed',
        metadata: expect.objectContaining({ importedRows: 1, skippedRows: 2, totalRows: 3 }),
      }),
    });
  });

  it('rejects CSV uploads larger than 1 MB in imports controller', async () => {
    const { importTransactions } = await import('./imports.controller');
    const oversized = Buffer.alloc(1024 * 1024 + 1, 'a');
    const fakeRequest = {
      user: { userId: 'user_1' },
      query: { dryRun: 'true' },
      id: 'req_big_csv',
      ip: '127.0.0.1',
      headers: {},
      file: async () => ({
        mimetype: 'text/csv',
        toBuffer: async () => oversized,
      }),
    } as any;
    const fakeReply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn(),
    } as any;

    await expect(importTransactions(fakeRequest, fakeReply)).rejects.toMatchObject({
      statusCode: 400,
      message: 'CSV file must be 1 MB or smaller',
    });
  });

  it('rejects >1 MB CSV multipart upload through Fastify /api/imports/transactions route with 400', async () => {
    const Fastify = (await import('fastify')).default;
    const multipart = (await import('@fastify/multipart')).default;
    const { authenticate } = await import('../../middleware/authenticate');
    const { errorHandler } = await import('../../utils/errors');
    const jwt = await import('../../utils/jwt');
    vi.spyOn(jwt, 'verifyAccessToken').mockReturnValue({ userId: 'user_1', sessionId: 'sess_1' } as any);

    const importsRoutes = (await import('./imports.routes')).default;
    const app = Fastify({ logger: false });
    app.setErrorHandler(errorHandler);
    app.decorate('authenticate', authenticate);
    await app.register(multipart, { limits: { files: 1, fileSize: 10 * 1024 * 1024 } });
    await app.register(importsRoutes, { prefix: '/api/imports' });
    await app.ready();

    const boundary = '----fintrackcsvlimit';
    const bigCsv = 'date,title,amount,type,account,category\n' + '2026-06-01,Test,10.00,EXPENSE,Checking,Food\n'.repeat(25000);
    expect(Buffer.byteLength(bigCsv)).toBeGreaterThan(1024 * 1024);

    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="oversized.csv"\r\nContent-Type: text/csv\r\n\r\n`),
      Buffer.from(bigCsv),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/api/imports/transactions?dryRun=true',
      headers: {
        authorization: 'Bearer valid_token',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('CSV file must be 1 MB or smaller');
    await app.close();
  });
});
