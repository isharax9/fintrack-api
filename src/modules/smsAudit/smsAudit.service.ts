import { createHash } from 'crypto';
import {
  NotificationType,
  Prisma,
  SmsAuditStatus,
  SmsParseSource,
} from '@prisma/client';
import { prisma } from '../../config/db';
import { badRequest, conflict, notFound } from '../../utils/errors';
import { matchBankFromSmsSender, matchBrandFromText, normalizeBrandKey } from '../../utils/brandMatcher';
import { RequestMetadata } from '../../utils/requestContext';
import { createAuditLog } from '../audit/audit.service';
import { createNotification } from '../notifications/notifications.service';
import { BankSmsParseContext, parseBankSms } from '../transactions/transactions.service';
import {
  ApproveSmsAuditInput,
  IngestSmsInput,
  RejectSmsAuditInput,
  SmsAuditQuery,
  UpdateSmsAuditInput,
} from './smsAudit.schema';

const BUCKET_MS = 5 * 60 * 1000;
const SMS_AUDIT_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 20_000,
} as const;

export const computeSmsDedupeHash = (
  userId: string,
  sender: string,
  rawMessage: string,
  receivedAt: Date,
): string => {
  const normalizedSender = sender.trim().toUpperCase();
  const normalizedRaw = rawMessage.trim().replace(/\s+/g, ' ');
  const timeBucket = Math.floor(receivedAt.getTime() / BUCKET_MS);
  return createHash('sha256')
    .update(`${userId}|${normalizedSender}|${normalizedRaw}|${timeBucket}`)
    .digest('hex');
};

const smsAuditInclude = {
  category: true,
  account: true,
  postedTransaction: true,
} satisfies Prisma.SmsAuditItemInclude;

const BATCH_PARSE_CONCURRENCY = 5;

const runWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current]);
    }
  });

  await Promise.all(runners);
  return results;
};

type IngestSmsOptions = {
  parseContext?: BankSmsParseContext;
  skipAccountLookup?: boolean;
  skipExistingLookup?: boolean;
  skipNotification?: boolean;
  precomputedReceivedAt?: Date;
  precomputedDedupeHash?: string;
  preParsed?: Awaited<ReturnType<typeof parseBankSms>>;
};

export const ingestSms = async (
  userId: string,
  data: IngestSmsInput,
  metadata: RequestMetadata,
  options: IngestSmsOptions = {},
) => {
  if (data.accountId && !options.skipAccountLookup) {
    const account = await prisma.account.findUnique({ where: { id: data.accountId } });
    if (!account || account.userId !== userId) {
      throw badRequest('Invalid account');
    }
  }

  const receivedAt = options.precomputedReceivedAt ?? (data.receivedAt ? new Date(data.receivedAt) : new Date());
  const parsed =
    options.preParsed ??
    (await parseBankSms(userId, {
      sender: data.sender,
      rawMessage: data.rawMessage,
      receivedAt,
      accountId: data.accountId,
      context: options.parseContext,
    }));

  if (!parsed.isTransactional) {
    return {
      status: 'IGNORED' as const,
      reason: parsed.reason,
      item: null,
    };
  }

  const dedupeHash =
    options.precomputedDedupeHash ??
    computeSmsDedupeHash(userId, data.sender, data.rawMessage, receivedAt);

  if (!options.skipExistingLookup) {
    const existing = await prisma.smsAuditItem.findUnique({
      where: {
        userId_dedupeHash: {
          userId,
          dedupeHash,
        },
      },
      include: smsAuditInclude,
    });

    if (existing) {
      return {
        status: 'DUPLICATE' as const,
        item: existing,
      };
    }
  }

  const senderBrandKey = matchBankFromSmsSender(data.sender);
  const merchantBrandKey = matchBrandFromText(
    [parsed.merchant, parsed.title].filter(Boolean).join(' '),
  );

  const shouldAutoPost =
    Boolean(data.autoPost) &&
    parsed.isKnownSender &&
    parsed.confidence >= 0.85 &&
    parsed.amount > 0 &&
    Boolean(parsed.categoryId);

  try {
    if (shouldAutoPost) {
      const { item, transaction } = await prisma.$transaction(async (tx) => {
        const reviewedAt = new Date();
        const txDate = new Date(parsed.date);
        const notes = parsed.bankReference
          ? `SMS Ref: ${parsed.bankReference}`
          : `Auto-posted from ${data.sender.trim()} SMS`;

        const txData: Prisma.TransactionUncheckedCreateInput = {
          userId,
          categoryId: parsed.categoryId,
          accountId: parsed.accountId || null,
          title: parsed.title,
          amount: parsed.amount,
          type: parsed.type,
          date: txDate,
          notes,
          ...(merchantBrandKey ? { brandKey: merchantBrandKey } : {}),
        };

        const createdTx = await tx.transaction.create({
          data: txData,
          include: { category: true, account: true, tags: true },
        });

        if (parsed.accountId) {
          const delta = parsed.type === 'INCOME' ? parsed.amount : -parsed.amount;
          await tx.account.update({
            where: { id: parsed.accountId },
            data: { balance: { increment: delta } },
          });
        }

        const created = await tx.smsAuditItem.create({
          data: {
            userId,
            sender: data.sender.trim(),
            rawMessage: data.rawMessage.trim(),
            receivedAt,
            dedupeHash,
            deviceMessageId: data.deviceMessageId,
            status: SmsAuditStatus.APPROVED,
            reviewedAt,
            postedTransactionId: createdTx.id,
            parseSource:
              parsed.parseSource === 'GEMINI'
                ? SmsParseSource.GEMINI
                : SmsParseSource.ALGORITHM,
            confidence: parsed.confidence,
            title: parsed.title,
            amount: parsed.amount,
            type: parsed.type,
            categoryId: parsed.categoryId,
            accountId: parsed.accountId || null,
            transactionDate: txDate,
            merchant: parsed.merchant,
            bankReference: parsed.bankReference,
            currency: parsed.currency,
            notes,
            ...(merchantBrandKey ? { brandKey: merchantBrandKey } : {}),
            ...(senderBrandKey ? { senderBrandKey } : {}),
          },
          include: smsAuditInclude,
        });

        if (!options.skipNotification) {
          await createNotification(
            {
              userId,
              type: NotificationType.SYSTEM,
              title: 'Auto-posted SMS transaction',
              message: `${parsed.title} (${parsed.currency} ${parsed.amount.toFixed(2)}) from ${data.sender.trim()} was automatically recorded.`,
              entityType: 'SmsAuditItem',
              entityId: created.id,
              metadata: {
                sender: created.sender,
                amount: parsed.amount,
                type: parsed.type,
                title: parsed.title,
                postedTransactionId: createdTx.id,
              },
            },
            tx,
          );
        }

        await createAuditLog(
          {
            userId,
            action: 'SMS_AUDIT_AUTO_POSTED',
            entityType: 'SmsAuditItem',
            entityId: created.id,
            ...metadata,
            metadata: {
              sender: created.sender,
              parseSource: created.parseSource,
              confidence: parsed.confidence,
              postedTransactionId: createdTx.id,
              amount: created.amount.toString(),
              type: parsed.type,
            },
          },
          tx,
        );

        return { item: created, transaction: createdTx };
      }, SMS_AUDIT_TX_OPTIONS);

      return {
        status: 'AUTO_POSTED' as const,
        transactionId: transaction.id,
        item,
      };
    }

    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.smsAuditItem.create({
        data: {
          userId,
          sender: data.sender.trim(),
          rawMessage: data.rawMessage.trim(),
          receivedAt,
          dedupeHash,
          deviceMessageId: data.deviceMessageId,
          status: SmsAuditStatus.PENDING,
          parseSource:
            parsed.parseSource === 'GEMINI'
              ? SmsParseSource.GEMINI
              : SmsParseSource.ALGORITHM,
          confidence: parsed.confidence,
          title: parsed.title,
          amount: parsed.amount,
          type: parsed.type,
          categoryId: parsed.categoryId || null,
          accountId: parsed.accountId || null,
          transactionDate: new Date(parsed.date),
          merchant: parsed.merchant,
          bankReference: parsed.bankReference,
          currency: parsed.currency,
          notes: parsed.bankReference ? `Ref: ${parsed.bankReference}` : undefined,
          ...(merchantBrandKey ? { brandKey: merchantBrandKey } : {}),
          ...(senderBrandKey ? { senderBrandKey } : {}),
        },
        include: smsAuditInclude,
      });

      if (!options.skipNotification) {
        await createNotification(
          {
            userId,
            type: NotificationType.SYSTEM,
            title: 'New SMS transaction for review',
            message: `${parsed.title} (${parsed.currency} ${parsed.amount.toFixed(2)}) detected from ${data.sender.trim()}`,
            entityType: 'SmsAuditItem',
            entityId: created.id,
            metadata: {
              sender: created.sender,
              amount: parsed.amount,
              type: parsed.type,
              title: parsed.title,
            },
          },
          tx,
        );
      }

      await createAuditLog(
        {
          userId,
          action: 'SMS_AUDIT_INGESTED',
          entityType: 'SmsAuditItem',
          entityId: created.id,
          ...metadata,
          metadata: {
            sender: created.sender,
            parseSource: created.parseSource,
            amount: created.amount.toString(),
          },
        },
        tx,
      );

      return created;
    }, SMS_AUDIT_TX_OPTIONS);

    return {
      status: 'QUEUED' as const,
      item,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const duplicate = await prisma.smsAuditItem.findUnique({
        where: {
          userId_dedupeHash: {
            userId,
            dedupeHash,
          },
        },
        include: smsAuditInclude,
      });
      if (duplicate) {
        return {
          status: 'DUPLICATE' as const,
          item: duplicate,
        };
      }
    }
    throw error;
  }
};

export const ingestSmsBatch = async (
  userId: string,
  items: IngestSmsInput[],
  metadata: RequestMetadata,
) => {
  type BatchResult = {
    index: number;
    status: 'QUEUED' | 'AUTO_POSTED' | 'DUPLICATE' | 'IGNORED' | 'ERROR';
    item?: unknown;
    transactionId?: string | null;
    reason?: string;
  };

  if (items.length === 0) {
    return { results: [] as BatchResult[] };
  }

  // 1. Precompute receivedAt & dedupeHash for every item in the batch
  const prepared = items.map((entry, index) => {
    const receivedAt = entry.receivedAt ? new Date(entry.receivedAt) : new Date();
    const dedupeHash = computeSmsDedupeHash(userId, entry.sender, entry.rawMessage, receivedAt);
    return { index, entry, receivedAt, dedupeHash };
  });

  const uniqueHashes = [...new Set(prepared.map((p) => p.dedupeHash))];

  // 2. Hoist categories, accounts, user currency, and existing dedupe items ONCE per batch
  const [categories, accounts, user, existingRows] = await Promise.all([
    prisma.category.findMany({ where: { userId } }),
    prisma.account.findMany({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { currency: true } }),
    prisma.smsAuditItem.findMany({
      where: { userId, dedupeHash: { in: uniqueHashes } },
      include: smsAuditInclude,
    }),
  ]);

  const parseContext: BankSmsParseContext = {
    categories,
    accounts,
    currency: user?.currency || 'LKR',
  };
  const ownedAccountIds = new Set(accounts.map((a) => a.id));
  const existingByHash = new Map(existingRows.map((row) => [row.dedupeHash, row]));

  const results = new Array<BatchResult>(items.length);

  // 3. Classify DB duplicates, invalid accounts, and intra-batch duplicates before parsing
  type WorkItem = (typeof prepared)[number];
  const toProcess: WorkItem[] = [];
  const intraBatchDuplicates = new Map<string, number[]>();
  const primaryByHash = new Map<string, number>();

  for (const item of prepared) {
    if (item.entry.accountId && !ownedAccountIds.has(item.entry.accountId)) {
      results[item.index] = {
        index: item.index,
        status: 'ERROR',
        reason: 'Invalid account',
      };
      continue;
    }

    const dbExisting = existingByHash.get(item.dedupeHash);
    if (dbExisting) {
      results[item.index] = {
        index: item.index,
        status: 'DUPLICATE',
        item: dbExisting,
      };
      continue;
    }

    if (primaryByHash.has(item.dedupeHash)) {
      const dupList = intraBatchDuplicates.get(item.dedupeHash) ?? [];
      dupList.push(item.index);
      intraBatchDuplicates.set(item.dedupeHash, dupList);
      continue;
    }

    primaryByHash.set(item.dedupeHash, item.index);
    toProcess.push(item);
  }

  // 4. Parse unique candidate items with bounded concurrency (5 workers)
  const parsedCandidates = await runWithConcurrency(
    toProcess,
    BATCH_PARSE_CONCURRENCY,
    async (work) => {
      try {
        const parsed = await parseBankSms(userId, {
          sender: work.entry.sender,
          rawMessage: work.entry.rawMessage,
          receivedAt: work.receivedAt,
          accountId: work.entry.accountId,
          context: parseContext,
        });
        return { work, parsed, error: null as unknown };
      } catch (error) {
        return { work, parsed: null, error };
      }
    },
  );

  // 5. Persist parsed items sequentially (avoiding account-row lock contention on autoPost)
  //    with per-item notifications suppressed.
  let queuedCount = 0;
  let autoPostedCount = 0;

  for (const candidate of parsedCandidates) {
    const { work, parsed, error } = candidate;
    const dupIndices = intraBatchDuplicates.get(work.dedupeHash) ?? [];

    if (error || !parsed) {
      const reason = error instanceof Error ? error.message : 'Failed to ingest SMS item';
      results[work.index] = { index: work.index, status: 'ERROR', reason };
      for (const dupIdx of dupIndices) {
        results[dupIdx] = { index: dupIdx, status: 'ERROR', reason };
      }
      continue;
    }

    if (!parsed.isTransactional) {
      results[work.index] = {
        index: work.index,
        status: 'IGNORED',
        reason: parsed.reason,
      };
      for (const dupIdx of dupIndices) {
        results[dupIdx] = {
          index: dupIdx,
          status: 'IGNORED',
          reason: parsed.reason,
        };
      }
      continue;
    }

    try {
      const outcome = await ingestSms(userId, work.entry, metadata, {
        parseContext,
        skipAccountLookup: true,
        skipExistingLookup: true,
        skipNotification: true,
        precomputedReceivedAt: work.receivedAt,
        precomputedDedupeHash: work.dedupeHash,
        preParsed: parsed,
      });

      if (outcome.status === 'QUEUED') queuedCount += 1;
      else if (outcome.status === 'AUTO_POSTED') autoPostedCount += 1;

      if (
        outcome.status === 'QUEUED' ||
        outcome.status === 'AUTO_POSTED' ||
        outcome.status === 'DUPLICATE'
      ) {
        results[work.index] = {
          index: work.index,
          status: outcome.status,
          item: outcome.item,
          transactionId: 'transactionId' in outcome ? outcome.transactionId : null,
        };
        for (const dupIdx of dupIndices) {
          results[dupIdx] = {
            index: dupIdx,
            status: 'DUPLICATE',
            item: outcome.item,
          };
        }
      } else {
        results[work.index] = {
          index: work.index,
          status: 'IGNORED',
          reason: outcome.reason,
        };
        for (const dupIdx of dupIndices) {
          results[dupIdx] = {
            index: dupIdx,
            status: 'IGNORED',
            reason: outcome.reason,
          };
        }
      }
    } catch (persistError) {
      const reason =
        persistError instanceof Error ? persistError.message : 'Failed to ingest SMS item';
      results[work.index] = { index: work.index, status: 'ERROR', reason };
      for (const dupIdx of dupIndices) {
        results[dupIdx] = { index: dupIdx, status: 'ERROR', reason };
      }
    }
  }

  // 6. Emit at most ONE summary notification for the entire batch
  const totalProcessed = queuedCount + autoPostedCount;
  if (totalProcessed > 0) {
    const parts: string[] = [];
    if (queuedCount > 0) parts.push(`${queuedCount} queued for review`);
    if (autoPostedCount > 0) parts.push(`${autoPostedCount} auto-posted`);
    await createNotification({
      userId,
      type: NotificationType.SYSTEM,
      title: 'SMS batch sync complete',
      message: `Processed ${totalProcessed} SMS transaction${totalProcessed === 1 ? '' : 's'}: ${parts.join(', ')}.`,
      entityType: 'SmsAuditBatch',
      metadata: {
        queuedCount,
        autoPostedCount,
        batchSize: items.length,
      },
    });
  }

  return { results };
};

export const getSmsAuditCounts = async (userId: string) => {
  const grouped = await prisma.smsAuditItem.groupBy({
    by: ['status'],
    where: { userId },
    _count: { _all: true },
  });

  const counts = {
    pending: 0,
    approved: 0,
    edited: 0,
    rejected: 0,
    total: 0,
  };

  for (const row of grouped) {
    const count = row._count._all;
    counts.total += count;
    if (row.status === SmsAuditStatus.PENDING) counts.pending = count;
    else if (row.status === SmsAuditStatus.APPROVED) counts.approved = count;
    else if (row.status === SmsAuditStatus.EDITED) counts.edited = count;
    else if (row.status === SmsAuditStatus.REJECTED) counts.rejected = count;
  }

  return counts;
};

export const listSmsAuditItems = async (userId: string, query: SmsAuditQuery) => {
  const where: Prisma.SmsAuditItemWhereInput = { userId };
  if (query.status !== 'ALL') {
    where.status = query.status as SmsAuditStatus;
  }
  if (query.search) {
    const s = query.search.trim();
    where.OR = [
      { title: { contains: s, mode: 'insensitive' } },
      { sender: { contains: s, mode: 'insensitive' } },
      { merchant: { contains: s, mode: 'insensitive' } },
      { rawMessage: { contains: s, mode: 'insensitive' } },
      { bankReference: { contains: s, mode: 'insensitive' } },
    ];
  }

  const skip = (query.page - 1) * query.limit;

  const [data, total, grouped] = await Promise.all([
    prisma.smsAuditItem.findMany({
      where,
      include: smsAuditInclude,
      orderBy: { receivedAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.smsAuditItem.count({ where }),
    prisma.smsAuditItem.groupBy({
      by: ['status'],
      where: { userId },
      _count: { _all: true },
    }),
  ]);

  const counts = {
    pending: 0,
    approved: 0,
    edited: 0,
    rejected: 0,
  };

  for (const row of grouped) {
    if (row.status === SmsAuditStatus.PENDING) counts.pending = row._count._all;
    else if (row.status === SmsAuditStatus.APPROVED) counts.approved = row._count._all;
    else if (row.status === SmsAuditStatus.EDITED) counts.edited = row._count._all;
    else if (row.status === SmsAuditStatus.REJECTED) counts.rejected = row._count._all;
  }

  return {
    data,
    meta: {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    },
    counts,
  };
};

export const getSmsAuditItem = async (userId: string, id: string) => {
  const item = await prisma.smsAuditItem.findUnique({
    where: { id },
    include: smsAuditInclude,
  });

  if (!item || item.userId !== userId) {
    throw notFound('SMS audit item not found');
  }

  return item;
};

export const updateSmsAuditItem = async (
  userId: string,
  id: string,
  data: UpdateSmsAuditInput,
  metadata: RequestMetadata,
) => {
  const existing = await getSmsAuditItem(userId, id);
  if (existing.status !== SmsAuditStatus.PENDING) {
    throw conflict(`Cannot edit SMS audit item with status ${existing.status}`);
  }

  if (data.categoryId) {
    const category = await prisma.category.findUnique({ where: { id: data.categoryId } });
    if (!category || category.userId !== userId) throw badRequest('Invalid category');
  }

  if (data.accountId) {
    const account = await prisma.account.findUnique({ where: { id: data.accountId } });
    if (!account || account.userId !== userId) throw badRequest('Invalid account');
  }

  return prisma.$transaction(async (tx) => {
    const updateData: Prisma.SmsAuditItemUpdateInput = {};
    if (data.title !== undefined) updateData.title = data.title;
    if (data.amount !== undefined) updateData.amount = data.amount;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.merchant !== undefined) updateData.merchant = data.merchant;
    if (data.brandKey !== undefined) updateData.brandKey = normalizeBrandKey(data.brandKey);
    if (data.transactionDate !== undefined) {
      updateData.transactionDate = new Date(data.transactionDate);
    }
    if (data.categoryId !== undefined) {
      updateData.category =
        data.categoryId === null ? { disconnect: true } : { connect: { id: data.categoryId } };
    }
    if (data.accountId !== undefined) {
      updateData.account =
        data.accountId === null ? { disconnect: true } : { connect: { id: data.accountId } };
    }

    const updated = await tx.smsAuditItem.update({
      where: { id },
      data: updateData,
      include: smsAuditInclude,
    });

    await createAuditLog(
      {
        userId,
        action: 'SMS_AUDIT_UPDATED',
        entityType: 'SmsAuditItem',
        entityId: updated.id,
        ...metadata,
        metadata: {
          title: updated.title,
          amount: updated.amount.toString(),
          type: updated.type,
        },
      },
      tx,
    );

    return updated;
  }, SMS_AUDIT_TX_OPTIONS);
};

export const approveSmsAuditItem = async (
  userId: string,
  id: string,
  data: ApproveSmsAuditInput,
  metadata: RequestMetadata,
) => {
  const item = await prisma.smsAuditItem.findUnique({ where: { id } });
  if (!item || item.userId !== userId) {
    throw notFound('SMS audit item not found');
  }

  if (item.status !== SmsAuditStatus.PENDING) {
    throw conflict(`SMS audit item has already been ${item.status.toLowerCase()}`);
  }

  const title = data.title ?? item.title;
  const amount = data.amount ?? Number(item.amount);
  const type = data.type ?? item.type;
  const categoryId = data.categoryId ?? item.categoryId;
  const accountId = data.accountId !== undefined ? data.accountId : item.accountId;
  const transactionDate = data.transactionDate
    ? new Date(data.transactionDate)
    : item.transactionDate;
  const notes = data.notes !== undefined ? data.notes : item.notes;
  const resolvedBrandKey =
    data.brandKey !== undefined
      ? normalizeBrandKey(data.brandKey)
      : item.brandKey ?? matchBrandFromText([item.merchant, title].filter(Boolean).join(' '));

  if (!categoryId) {
    throw badRequest('categoryId is required to approve an SMS transaction');
  }

  const uniqueTagIds = data.tagIds && data.tagIds.length > 0 ? [...new Set(data.tagIds)] : [];
  const [category, account, tags] = await Promise.all([
    prisma.category.findUnique({ where: { id: categoryId } }),
    accountId ? prisma.account.findUnique({ where: { id: accountId } }) : Promise.resolve(null),
    uniqueTagIds.length > 0
      ? prisma.tag.findMany({ where: { id: { in: uniqueTagIds }, userId } })
      : Promise.resolve([]),
  ]);

  if (!category || category.userId !== userId) {
    throw badRequest('Invalid category');
  }

  if (accountId && (!account || account.userId !== userId)) {
    throw badRequest('Invalid account');
  }

  if (uniqueTagIds.length > 0 && tags.length !== uniqueTagIds.length) {
    throw badRequest('Invalid tag');
  }

  const overridesSupplied =
    (data.title !== undefined && data.title !== item.title) ||
    (data.amount !== undefined && data.amount !== Number(item.amount)) ||
    (data.type !== undefined && data.type !== item.type) ||
    (data.categoryId !== undefined && data.categoryId !== item.categoryId) ||
    (data.accountId !== undefined && data.accountId !== item.accountId) ||
    (data.transactionDate !== undefined &&
      new Date(data.transactionDate).getTime() !== item.transactionDate.getTime()) ||
    (data.notes !== undefined && data.notes !== item.notes) ||
    uniqueTagIds.length > 0;

  const previouslyEdited = item.updatedAt.getTime() > item.createdAt.getTime();
  const finalStatus =
    overridesSupplied || previouslyEdited ? SmsAuditStatus.EDITED : SmsAuditStatus.APPROVED;
  const reviewedAt = new Date();
  const txNotes =
    notes || (item.bankReference ? `SMS Ref: ${item.bankReference}` : `From ${item.sender} SMS`);

  return prisma.$transaction(async (tx) => {
    const claim = await tx.smsAuditItem.updateMany({
      where: {
        id: item.id,
        userId,
        status: SmsAuditStatus.PENDING,
      },
      data: {
        status: finalStatus,
        reviewedAt,
        title,
        amount,
        type,
        categoryId,
        accountId: accountId ?? null,
        transactionDate,
        notes,
        ...(data.brandKey !== undefined ? { brandKey: resolvedBrandKey } : {}),
      },
    });

    if (claim.count === 0) {
      throw conflict('SMS audit item has already been reviewed');
    }

    const txData: Prisma.TransactionUncheckedCreateInput = {
      userId,
      categoryId,
      accountId: accountId ?? null,
      title,
      amount,
      type,
      date: transactionDate,
      notes: txNotes,
      ...(resolvedBrandKey ? { brandKey: resolvedBrandKey } : {}),
    };
    if (uniqueTagIds.length > 0) {
      txData.tags = { connect: uniqueTagIds.map((tagId) => ({ id: tagId })) };
    }

    const createdTx = await tx.transaction.create({ data: txData });

    let updatedAccount = account;
    if (accountId) {
      const delta = type === 'INCOME' ? amount : -amount;
      updatedAccount = await tx.account.update({
        where: { id: accountId },
        data: { balance: { increment: delta } },
      });
    }

    const updatedItemScalar = await tx.smsAuditItem.update({
      where: { id: item.id },
      data: {
        postedTransactionId: createdTx.id,
      },
    });

    await createAuditLog(
      {
        userId,
        action: 'SMS_AUDIT_APPROVED',
        entityType: 'SmsAuditItem',
        entityId: updatedItemScalar.id,
        ...metadata,
        metadata: {
          status: finalStatus,
          postedTransactionId: createdTx.id,
          amount: amount.toString(),
          type,
          accountId: accountId ?? null,
        },
      },
      tx,
    );

    const transaction = {
      ...createdTx,
      category,
      account: updatedAccount ?? null,
      tags,
    };

    const updatedItem = {
      ...updatedItemScalar,
      category,
      account: updatedAccount ?? null,
      postedTransaction: createdTx,
    };

    return {
      item: updatedItem,
      transaction,
    };
  }, SMS_AUDIT_TX_OPTIONS);
};

export const rejectSmsAuditItem = async (
  userId: string,
  id: string,
  data: RejectSmsAuditInput,
  metadata: RequestMetadata,
) => {
  return prisma.$transaction(async (tx) => {
    const item = await tx.smsAuditItem.findUnique({ where: { id } });
    if (!item || item.userId !== userId) {
      throw notFound('SMS audit item not found');
    }

    if (item.status !== SmsAuditStatus.PENDING) {
      throw conflict(`SMS audit item has already been ${item.status.toLowerCase()}`);
    }

    const reviewedAt = new Date();
    const claim = await tx.smsAuditItem.updateMany({
      where: {
        id: item.id,
        userId,
        status: SmsAuditStatus.PENDING,
      },
      data: {
        status: SmsAuditStatus.REJECTED,
        reviewedAt,
        rejectionReason: data.reason,
      },
    });

    if (claim.count === 0) {
      throw conflict('SMS audit item has already been reviewed');
    }

    const updated = await tx.smsAuditItem.findUnique({
      where: { id: item.id },
      include: smsAuditInclude,
    });

    await createAuditLog(
      {
        userId,
        action: 'SMS_AUDIT_REJECTED',
        entityType: 'SmsAuditItem',
        entityId: item.id,
        ...metadata,
        metadata: {
          reason: data.reason ?? null,
        },
      },
      tx,
    );

    return { item: updated! };
  }, SMS_AUDIT_TX_OPTIONS);
};

export const deleteSmsAuditItem = async (
  userId: string,
  id: string,
  metadata: RequestMetadata,
) => {
  const existing = await getSmsAuditItem(userId, id);

  await prisma.$transaction(async (tx) => {
    await tx.smsAuditItem.delete({ where: { id } });

    await createAuditLog(
      {
        userId,
        action: 'SMS_AUDIT_DELETED',
        entityType: 'SmsAuditItem',
        entityId: existing.id,
        ...metadata,
        metadata: {
          status: existing.status,
          postedTransactionId: existing.postedTransactionId ?? null,
        },
      },
      tx,
    );
  }, SMS_AUDIT_TX_OPTIONS);
};
