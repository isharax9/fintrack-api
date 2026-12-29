import { SmsAuditStatus, SmsParseSource, TransactionType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    smsAuditItem: {
      findUnique: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    account: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    category: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    tag: {
      findMany: vi.fn(),
    },
    transaction: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  createAuditLog: vi.fn(),
  createNotification: vi.fn(),
  parseBankSms: vi.fn(),
}));

vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));
vi.mock('../audit/audit.service', () => ({ createAuditLog: mocks.createAuditLog }));
vi.mock('../notifications/notifications.service', () => ({
  createNotification: mocks.createNotification,
}));
vi.mock('../transactions/transactions.service', () => ({
  parseBankSms: mocks.parseBankSms,
}));

describe('smsAudit service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (cb) => cb(mocks.prisma));
    mocks.prisma.category.findMany.mockResolvedValue([]);
    mocks.prisma.account.findMany.mockResolvedValue([]);
    mocks.prisma.user.findUnique.mockResolvedValue({ currency: 'LKR' });
    mocks.prisma.smsAuditItem.findMany.mockResolvedValue([]);
  });

  it('ignores OTP and non-transactional SMS without persisting', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms.mockResolvedValue({
      isTransactional: false,
      reason: 'OTP or verification SMS',
    });

    const res = await smsAuditService.ingestSms(
      'user_1',
      {
        sender: 'COMBANK',
        rawMessage: 'Your OTP is 441209. Do not share.',
      },
      { requestId: 'req_1' },
    );

    expect(res).toEqual({
      status: 'IGNORED',
      reason: 'OTP or verification SMS',
      item: null,
    });
    expect(mocks.prisma.smsAuditItem.create).not.toHaveBeenCalled();
  });

  it('computes identical dedupeHash inside 5-min bucket regardless of deviceMessageId and returns DUPLICATE', async () => {
    const smsAuditService = await import('./smsAudit.service');

    const h1 = smsAuditService.computeSmsDedupeHash(
      'user_1',
      ' combank ',
      'Purchase of LKR 1,200.00 at Keells',
      new Date('2026-10-12T10:01:00.000Z'),
    );
    const h2 = smsAuditService.computeSmsDedupeHash(
      'user_1',
      'COMBANK',
      'Purchase  of   LKR 1,200.00 at Keells',
      new Date('2026-10-12T10:04:00.000Z'),
    );
    expect(h1).toBe(h2);

    mocks.parseBankSms.mockResolvedValue({
      isTransactional: true,
      title: 'Keells',
      amount: 1200,
      type: 'EXPENSE',
      categoryId: 'cat_food',
      categoryName: 'Food',
      date: '2026-10-12',
      currency: 'LKR',
      parseSource: 'ALGORITHM',
      confidence: 0.95,
    });
    mocks.prisma.smsAuditItem.findUnique.mockResolvedValue({ id: 'sms_existing', dedupeHash: h1 });

    const res = await smsAuditService.ingestSms(
      'user_1',
      {
        sender: 'COMBANK',
        rawMessage: 'Purchase of LKR 1,200.00 at Keells',
        receivedAt: '2026-10-12T10:04:00.000Z',
        deviceMessageId: 'android_msg_99',
      },
      { requestId: 'req_dup' },
    );

    expect(res.status).toBe('DUPLICATE');
    expect(res.item?.id).toBe('sms_existing');
    expect(mocks.prisma.smsAuditItem.create).not.toHaveBeenCalled();
  });

  it('queues new transactional SMS and creates SYSTEM notification', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms.mockResolvedValue({
      isTransactional: true,
      title: 'Keells Super',
      merchant: 'Keells Super',
      amount: 4850,
      type: 'EXPENSE',
      categoryId: 'cat_food',
      categoryName: 'Food',
      accountId: 'acc_1',
      accountName: 'ComBank',
      bankReference: 'REF123',
      date: '2026-10-12',
      currency: 'LKR',
      parseSource: 'ALGORITHM',
      confidence: 0.95,
    });
    mocks.prisma.smsAuditItem.findUnique.mockResolvedValue(null);
    mocks.prisma.smsAuditItem.create.mockImplementation(async ({ data }) => ({
      id: 'sms_1',
      ...data,
    }));

    const res = await smsAuditService.ingestSms(
      'user_1',
      {
        sender: 'COMBANK',
        rawMessage: 'Purchase of LKR 4,850.00 at KEELLS SUPER Ref: REF123',
        receivedAt: '2026-10-12T10:01:00.000Z',
        deviceMessageId: 'dev_1',
      },
      { requestId: 'req_q' },
    );

    expect(res.status).toBe('QUEUED');
    expect(res.item?.id).toBe('sms_1');
    expect(mocks.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user_1',
        type: 'SYSTEM',
        entityType: 'SmsAuditItem',
        entityId: 'sms_1',
      }),
      mocks.prisma,
    );
  });

  it('handles intra-batch duplicates and ignored items in ingestSmsBatch without aborting valid items', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms
      .mockResolvedValueOnce({
        isTransactional: true,
        title: 'Keells',
        amount: 1000,
        type: 'EXPENSE',
        categoryId: 'cat_food',
        categoryName: 'Food',
        date: '2026-10-12',
        currency: 'LKR',
        parseSource: 'ALGORITHM',
        confidence: 0.9,
      })
      .mockResolvedValueOnce({
        isTransactional: false,
        reason: 'OTP or verification SMS',
      });

    const createdItem = {
      id: 'sms_batch_1',
      sender: 'COMBANK',
      title: 'Keells',
      amount: 1000,
    };

    mocks.prisma.smsAuditItem.create.mockResolvedValue(createdItem);

    const res = await smsAuditService.ingestSmsBatch(
      'user_1',
      [
        {
          sender: 'COMBANK',
          rawMessage: 'Spent LKR 1,000 at Keells',
          receivedAt: '2026-10-12T10:01:00.000Z',
        },
        {
          sender: 'COMBANK',
          rawMessage: 'Spent LKR 1,000 at Keells',
          receivedAt: '2026-10-12T10:02:00.000Z',
        },
        {
          sender: 'COMBANK',
          rawMessage: 'Your OTP is 123456',
          receivedAt: '2026-10-12T10:03:00.000Z',
        },
      ],
      { requestId: 'req_batch' },
    );

    expect(res.results).toHaveLength(3);
    expect(res.results[0].status).toBe('QUEUED');
    expect(res.results[1].status).toBe('DUPLICATE');
    expect(res.results[2].status).toBe('IGNORED');
    // Hoisted lookups run once for the entire batch
    expect(mocks.prisma.category.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.account.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.smsAuditItem.findMany).toHaveBeenCalledTimes(1);
    // At most one summary notification for the batch
    expect(mocks.createNotification).toHaveBeenCalledTimes(1);
    expect(mocks.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user_1',
        type: 'SYSTEM',
        entityType: 'SmsAuditBatch',
      }),
    );
  });

  it('returns lightweight status counts from a single groupBy query', async () => {
    const smsAuditService = await import('./smsAudit.service');
    mocks.prisma.smsAuditItem.groupBy.mockResolvedValue([
      { status: SmsAuditStatus.PENDING, _count: { _all: 4 } },
      { status: SmsAuditStatus.APPROVED, _count: { _all: 12 } },
      { status: SmsAuditStatus.EDITED, _count: { _all: 3 } },
      { status: SmsAuditStatus.REJECTED, _count: { _all: 1 } },
    ]);

    const counts = await smsAuditService.getSmsAuditCounts('user_1');
    expect(counts).toEqual({
      pending: 4,
      approved: 12,
      edited: 3,
      rejected: 1,
      total: 20,
    });
    expect(mocks.prisma.smsAuditItem.groupBy).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.smsAuditItem.findMany).not.toHaveBeenCalled();
  });

  it('emits only one summary notification when batch ingests multiple unique items', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms.mockImplementation(async (_userId, params) => ({
      isTransactional: true,
      isKnownSender: true,
      title: params.rawMessage.includes('Keells') ? 'Keells' : 'Dialog',
      amount: params.rawMessage.includes('Keells') ? 1500 : 2500,
      type: 'EXPENSE',
      categoryId: 'cat_food',
      categoryName: 'Food',
      date: '2026-10-12',
      currency: 'LKR',
      parseSource: 'ALGORITHM',
      confidence: 0.95,
    }));

    let idCounter = 0;
    mocks.prisma.smsAuditItem.create.mockImplementation(async ({ data }) => ({
      id: `sms_b_${++idCounter}`,
      ...data,
    }));

    const res = await smsAuditService.ingestSmsBatch(
      'user_1',
      [
        { sender: 'COMBANK', rawMessage: 'Spent LKR 1,500 at Keells', receivedAt: '2026-10-12T10:01:00.000Z' },
        { sender: 'COMBANK', rawMessage: 'Paid LKR 2,500 to Dialog', receivedAt: '2026-10-12T10:02:00.000Z' },
      ],
      { requestId: 'req_multi_batch' },
    );

    expect(res.results.map((r) => r.status)).toEqual(['QUEUED', 'QUEUED']);
    expect(mocks.prisma.category.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.account.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.createNotification).toHaveBeenCalledTimes(1);
  });

  it('approves PENDING item atomically creating Transaction + updating Account.balance + marking EDITED when overridden, and rejects double-approve with 409', async () => {
    const smsAuditService = await import('./smsAudit.service');

    const now = new Date('2026-10-12T10:00:00.000Z');
    mocks.prisma.smsAuditItem.findUnique.mockResolvedValue({
      id: 'sms_pending',
      userId: 'user_1',
      sender: 'COMBANK',
      rawMessage: 'Spent LKR 2,000 at Keells',
      status: SmsAuditStatus.PENDING,
      parseSource: SmsParseSource.ALGORITHM,
      title: 'Keells',
      amount: 2000,
      type: TransactionType.EXPENSE,
      categoryId: 'cat_food',
      accountId: 'acc_1',
      transactionDate: now,
      notes: null,
      bankReference: null,
      createdAt: now,
      updatedAt: now,
    });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_food', userId: 'user_1' });
    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.smsAuditItem.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.transaction.create.mockResolvedValue({ id: 'tx_posted_1', amount: 2500 });
    mocks.prisma.smsAuditItem.update.mockImplementation(async ({ data }) => ({
      id: 'sms_pending',
      status: SmsAuditStatus.EDITED,
      ...data,
    }));

    const approved = await smsAuditService.approveSmsAuditItem(
      'user_1',
      'sms_pending',
      { amount: 2500, title: 'Keells Super Groceries' },
      { requestId: 'req_app' },
    );

    expect(approved.item.status).toBe(SmsAuditStatus.EDITED);
    expect(approved.transaction.id).toBe('tx_posted_1');
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_1' },
      data: { balance: { increment: -2500 } },
    });

    // Double approve -> 409 CONFLICT
    mocks.prisma.smsAuditItem.findUnique.mockResolvedValue({
      id: 'sms_pending',
      userId: 'user_1',
      status: SmsAuditStatus.EDITED,
    });
    await expect(
      smsAuditService.approveSmsAuditItem('user_1', 'sms_pending', {}, { requestId: 'req_app2' }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('rejects PENDING item and prevents double-rejection with 409', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce({
      id: 'sms_r',
      userId: 'user_1',
      status: SmsAuditStatus.PENDING,
    });
    mocks.prisma.smsAuditItem.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce({
      id: 'sms_r',
      status: SmsAuditStatus.REJECTED,
      rejectionReason: 'Duplicate manual entry',
    });

    const rejected = await smsAuditService.rejectSmsAuditItem(
      'user_1',
      'sms_r',
      { reason: 'Duplicate manual entry' },
      { requestId: 'req_rej' },
    );
    expect(rejected.item.status).toBe(SmsAuditStatus.REJECTED);

    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce({
      id: 'sms_r',
      userId: 'user_1',
      status: SmsAuditStatus.REJECTED,
    });
    await expect(
      smsAuditService.rejectSmsAuditItem('user_1', 'sms_r', {}, { requestId: 'req_rej2' }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('throws 409 CONFLICT without creating transaction or updating balance when concurrent approve/reject loses updateMany claim', async () => {
    const smsAuditService = await import('./smsAudit.service');
    const now = new Date('2026-10-12T10:00:00.000Z');

    mocks.prisma.smsAuditItem.findUnique.mockResolvedValue({
      id: 'sms_race',
      userId: 'user_1',
      sender: 'COMBANK',
      rawMessage: 'Spent LKR 2,000 at Keells',
      status: SmsAuditStatus.PENDING,
      parseSource: SmsParseSource.ALGORITHM,
      title: 'Keells',
      amount: 2000,
      type: TransactionType.EXPENSE,
      categoryId: 'cat_food',
      accountId: 'acc_1',
      transactionDate: now,
      notes: null,
      bankReference: null,
      createdAt: now,
      updatedAt: now,
    });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_food', userId: 'user_1' });
    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.smsAuditItem.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      smsAuditService.approveSmsAuditItem('user_1', 'sms_race', {}, { requestId: 'req_race_app' }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    expect(mocks.prisma.transaction.create).not.toHaveBeenCalled();
    expect(mocks.prisma.account.update).not.toHaveBeenCalled();

    await expect(
      smsAuditService.rejectSmsAuditItem('user_1', 'sms_race', { reason: 'dup' }, { requestId: 'req_race_rej' }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('deduplicates intra-batch items with mixed sender case and extra whitespace', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms.mockResolvedValueOnce({
      isTransactional: true,
      title: 'Keells',
      amount: 4850,
      type: 'EXPENSE',
      categoryId: 'cat_food',
      categoryName: 'Food',
      date: '2026-10-12',
      currency: 'LKR',
      parseSource: 'ALGORITHM',
      confidence: 0.95,
    });

    const created = { id: 'sms_norm_1', sender: 'COMBANK', amount: 4850 };
    mocks.prisma.smsAuditItem.create.mockResolvedValue(created);

    const res = await smsAuditService.ingestSmsBatch(
      'user_1',
      [
        {
          sender: ' combank ',
          rawMessage: 'Debited   Rs.4,850.00   at Keells',
          receivedAt: '2026-10-12T10:01:00.000Z',
          deviceMessageId: 'dev_a',
        },
        {
          sender: 'COMBANK',
          rawMessage: 'Debited Rs.4,850.00 at Keells',
          receivedAt: '2026-10-12T10:04:59.000Z',
          deviceMessageId: 'dev_b',
        },
      ],
      { requestId: 'req_norm_batch' },
    );

    expect(res.results).toHaveLength(2);
    expect(res.results[0].status).toBe('QUEUED');
    expect(res.results[1].status).toBe('DUPLICATE');
    expect(mocks.prisma.smsAuditItem.create).toHaveBeenCalledTimes(1);
  });

  it('auto-posts high-confidence known-bank SMS when autoPost is enabled', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms.mockResolvedValueOnce({
      isTransactional: true,
      isKnownSender: true,
      title: 'Acme Salary',
      merchant: 'Acme Salary',
      amount: 185000,
      type: 'INCOME',
      categoryId: 'cat_income',
      categoryName: 'Income',
      accountId: 'acc_boc',
      accountName: 'BOC Savings',
      bankReference: 'SAL1234',
      date: '2026-12-18',
      currency: 'LKR',
      parseSource: 'ALGORITHM',
      confidence: 0.95,
    });

    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce(null);
    mocks.prisma.transaction.create.mockResolvedValueOnce({
      id: 'tx_auto_1',
      title: 'Acme Salary',
      amount: 185000,
      type: TransactionType.INCOME,
    });
    mocks.prisma.account.update.mockResolvedValueOnce({ id: 'acc_boc', balance: 285000 });
    mocks.prisma.smsAuditItem.create.mockResolvedValueOnce({
      id: 'sms_auto_1',
      sender: 'BOC',
      status: SmsAuditStatus.APPROVED,
      postedTransactionId: 'tx_auto_1',
      amount: 185000,
    });

    const res = await smsAuditService.ingestSms(
      'user_1',
      {
        sender: 'BOC',
        rawMessage: 'BOC: Your A/C credited with LKR 185,000.00 from ACME SALARY. Ref SAL1234',
        autoPost: true,
      },
      { requestId: 'req_auto_1' },
    );

    expect(res.status).toBe('AUTO_POSTED');
    expect('transactionId' in res ? res.transactionId : null).toBe('tx_auto_1');
    expect(mocks.prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_boc' },
      data: { balance: { increment: 185000 } },
    });
    expect(mocks.prisma.smsAuditItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: SmsAuditStatus.APPROVED,
          postedTransactionId: 'tx_auto_1',
        }),
      }),
    );
  });

  it('queues SMS for review even when autoPost is true if sender is unknown or confidence is low', async () => {
    const smsAuditService = await import('./smsAudit.service');

    mocks.parseBankSms.mockResolvedValueOnce({
      isTransactional: true,
      isKnownSender: false,
      title: 'Unknown Transfer',
      amount: 5000,
      type: 'EXPENSE',
      categoryId: 'cat_food',
      categoryName: 'Food',
      date: '2026-12-18',
      currency: 'LKR',
      parseSource: 'ALGORITHM',
      confidence: 0.9,
    });

    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce(null);
    mocks.prisma.smsAuditItem.create.mockResolvedValueOnce({
      id: 'sms_q_1',
      sender: '+94701234567',
      status: SmsAuditStatus.PENDING,
      amount: 5000,
    });

    const res = await smsAuditService.ingestSms(
      'user_1',
      {
        sender: '+94701234567',
        rawMessage: 'Paid LKR 5,000.00 to shop',
        autoPost: true,
      },
      { requestId: 'req_q_1' },
    );

    expect(res.status).toBe('QUEUED');
    expect(mocks.prisma.transaction.create).not.toHaveBeenCalled();
  });

  it('validates item/category/account before opening $transaction, passes extended timeout, and uses scalar FKs in approveSmsAuditItem', async () => {
    const smsAuditService = await import('./smsAudit.service');
    const now = new Date('2026-12-18T10:00:00.000Z');

    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce({
      id: 'sms_opt_1',
      userId: 'user_1',
      sender: 'BOC',
      rawMessage: 'BOC Debit 2450',
      status: SmsAuditStatus.PENDING,
      parseSource: SmsParseSource.ALGORITHM,
      title: 'Keells',
      amount: 2450,
      type: TransactionType.EXPENSE,
      categoryId: 'cat_food',
      accountId: 'acc_1',
      transactionDate: now,
      notes: null,
      bankReference: '9911',
      createdAt: now,
      updatedAt: now,
    });
    mocks.prisma.category.findUnique.mockResolvedValueOnce({ id: 'cat_food', userId: 'user_1' });
    mocks.prisma.account.findUnique.mockResolvedValueOnce({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.smsAuditItem.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.prisma.transaction.create.mockResolvedValueOnce({
      id: 'tx_opt_1',
      userId: 'user_1',
      categoryId: 'cat_food',
      accountId: 'acc_1',
      amount: 2450,
    });
    mocks.prisma.account.update.mockResolvedValueOnce({ id: 'acc_1', balance: 47550 });
    mocks.prisma.smsAuditItem.update.mockResolvedValueOnce({
      id: 'sms_opt_1',
      status: SmsAuditStatus.APPROVED,
      postedTransactionId: 'tx_opt_1',
    });

    await smsAuditService.approveSmsAuditItem(
      'user_1',
      'sms_opt_1',
      { categoryId: 'cat_food' },
      { requestId: 'req_opt_1' },
    );

    expect(mocks.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      { maxWait: 10000, timeout: 20000 },
    );
    expect(mocks.prisma.transaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user_1',
          categoryId: 'cat_food',
          accountId: 'acc_1',
        }),
      }),
    );

    // Invalid category fails before opening write transaction
    vi.clearAllMocks();
    mocks.prisma.smsAuditItem.findUnique.mockResolvedValueOnce({
      id: 'sms_opt_2',
      userId: 'user_1',
      status: SmsAuditStatus.PENDING,
      title: 'Keells',
      amount: 2450,
      type: TransactionType.EXPENSE,
      categoryId: 'cat_missing',
      accountId: null,
      transactionDate: now,
      notes: null,
      createdAt: now,
      updatedAt: now,
    });
    mocks.prisma.category.findUnique.mockResolvedValueOnce(null);

    await expect(
      smsAuditService.approveSmsAuditItem('user_1', 'sms_opt_2', {}, { requestId: 'req_opt_2' }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });
});
