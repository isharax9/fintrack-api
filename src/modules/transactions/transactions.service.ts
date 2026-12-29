import { prisma } from '../../config/db';
import { env } from '../../config/env';
import { CreateTransactionInput, UpdateTransactionInput, TransactionQuery } from './transactions.schema';
import { Prisma } from '@prisma/client';
import { createAuditLog } from '../audit/audit.service';
import { RequestMetadata } from '../../utils/requestContext';
import { badRequest, notFound } from '../../utils/errors';
import { normalizeBrandKey, resolveExplicitOrInferredBrandKey } from '../../utils/brandMatcher';
import { addDays } from 'date-fns';
import {
  parseBankSmsWithGemini,
  parseReceiptWithGemini,
  parseWithGemini,
} from '../../services/ai.service';


export const buildTransactionWhere = async (userId: string, query: TransactionQuery) => {
  const where: Prisma.TransactionWhereInput = { userId };

  if (query.type) where.type = query.type;
  if (query.categoryId) where.categoryId = query.categoryId;
  if (query.accountId) where.accountId = query.accountId;
  if (query.tagId) {
    const tag = await prisma.tag.findFirst({
      where: { id: query.tagId, userId },
      select: { id: true },
    });
    if (!tag) throw badRequest('Invalid tag');
    where.tags = { some: { id: query.tagId, userId } };
  }
  if (query.from || query.to) {
    where.date = {};
    if (query.from) where.date.gte = new Date(query.from);
    if (query.to) where.date.lte = new Date(query.to);
  }

  if (query.search) {
    const raw = query.search.trim();
    const cleanForNum = raw.replace(/[,$€£¥₹]/g, '').trim();
    const numMatch = cleanForNum.match(/\b\d+(\.\d{1,2})?\b/);
    const num = numMatch ? parseFloat(numMatch[0]) : null;
    const tokens = raw.split(/\s+/).filter((t) => t.length > 0);

    const conditions: Prisma.TransactionWhereInput[] = [
      { title: { contains: raw, mode: 'insensitive' } },
      { notes: { contains: raw, mode: 'insensitive' } },
      { category: { name: { contains: raw, mode: 'insensitive' } } },
      { account: { name: { contains: raw, mode: 'insensitive' } } },
      { tags: { some: { name: { contains: raw, mode: 'insensitive' }, userId } } },
    ];

    for (const token of tokens) {
      const cleanToken = token.replace(/[^a-zA-Z0-9]/g, '');
      if (!cleanToken) continue;

      conditions.push(
        { title: { contains: cleanToken, mode: 'insensitive' } },
        { notes: { contains: cleanToken, mode: 'insensitive' } },
        { category: { name: { contains: cleanToken, mode: 'insensitive' } } },
        { account: { name: { contains: cleanToken, mode: 'insensitive' } } },
      );

      // Suffix/stem matching for close guesses (e.g. "groceries" -> "grocer", "keells" -> "keell")
      if (cleanToken.length > 4) {
        if (cleanToken.endsWith('ies')) {
          const stem = cleanToken.slice(0, -3);
          conditions.push(
            { category: { name: { contains: stem, mode: 'insensitive' } } },
            { title: { contains: stem, mode: 'insensitive' } },
          );
        } else if (cleanToken.endsWith('ing')) {
          const stem = cleanToken.slice(0, -3);
          conditions.push({ title: { contains: stem, mode: 'insensitive' } });
        } else if (cleanToken.endsWith('s') && !cleanToken.endsWith('ss')) {
          const stem = cleanToken.slice(0, -1);
          conditions.push(
            { category: { name: { contains: stem, mode: 'insensitive' } } },
            { title: { contains: stem, mode: 'insensitive' } },
          );
        }
      }
    }

    if (num !== null && !isNaN(num) && num > 0) {
      conditions.push({ amount: num });
      if (Number.isInteger(num)) {
        conditions.push({ amount: { gte: num, lte: num + 0.99 } });
      }
    }

    const upper = raw.toUpperCase();
    if (upper === 'INCOME' || upper === 'SALARY' || upper === 'INFLOW') {
      conditions.push({ type: 'INCOME' });
    } else if (upper === 'EXPENSE' || upper === 'SPENT' || upper === 'OUTFLOW') {
      conditions.push({ type: 'EXPENSE' });
    }

    where.OR = conditions;
  }

  return where;
};

export const listTransactions = async (userId: string, query: TransactionQuery) => {
  const where = await buildTransactionWhere(userId, query);
  const skip = (query.page - 1) * query.limit;
  
  const [data, total] = await Promise.all([
    prisma.transaction.findMany({
      where,
      include: { account: true, category: true, tags: true },
      orderBy: { date: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.transaction.count({ where })
  ]);

  return {
    data,
    meta: {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit)
    }
  };
};

export const createTransaction = async (userId: string, data: CreateTransactionInput, metadata: RequestMetadata) => {
  const uniqueTagIds = data.tagIds && data.tagIds.length > 0 ? [...new Set(data.tagIds)] : [];

  const [category, account, tags] = await Promise.all([
    prisma.category.findUnique({ where: { id: data.categoryId } }),
    data.accountId ? prisma.account.findUnique({ where: { id: data.accountId } }) : Promise.resolve(null),
    uniqueTagIds.length > 0
      ? prisma.tag.findMany({
          where: { id: { in: uniqueTagIds }, userId },
          select: { id: true },
        })
      : Promise.resolve([]),
  ]);

  if (!category || category.userId !== userId) throw badRequest('Invalid category');
  if (data.accountId && (!account || account.userId !== userId)) throw badRequest('Invalid account');
  if (uniqueTagIds.length > 0 && tags.length !== uniqueTagIds.length) throw badRequest('Invalid tag');

  return prisma.$transaction(async (tx) => {
    // 1. Create transaction with optional tags
    const resolvedBrandKey = resolveExplicitOrInferredBrandKey(
      data.brandKey,
      [data.title, data.notes].filter(Boolean).join(' '),
    );
    const _data: Prisma.TransactionCreateInput = {
      user: { connect: { id: userId } },
      category: { connect: { id: data.categoryId } },
      title: data.title,
      amount: data.amount,
      type: data.type,
      date: new Date(data.date),
      notes: data.notes,
      ...(resolvedBrandKey !== null ? { brandKey: resolvedBrandKey } : data.brandKey === null ? { brandKey: null } : {}),
    };

    if (data.accountId) {
      _data.account = { connect: { id: data.accountId } };
    }

    if (data.tagIds && data.tagIds.length > 0) {
      _data.tags = {
        connect: data.tagIds.map(id => ({ id }))
      };
    }

    const transaction = await tx.transaction.create({
      data: _data,
      include: { category: true, tags: true }
    });

    // 2. Adjust account balance if account is specified
    if (data.accountId) {
      const incrementValue = data.type === 'INCOME' ? data.amount : -data.amount;
      await tx.account.update({
        where: { id: data.accountId },
        data: { balance: { increment: incrementValue } },
      });
    }

    await createAuditLog({
      userId,
      action: 'TRANSACTION_CREATED',
      entityType: 'Transaction',
      entityId: transaction.id,
      ...metadata,
      metadata: {
        accountId: transaction.accountId,
        categoryId: transaction.categoryId,
        type: transaction.type,
        amount: transaction.amount.toString(),
      },
    }, tx);

    return transaction;
  });
};

export const getTransaction = async (userId: string, id: string) => {
  const transaction = await prisma.transaction.findUnique({
    where: { id },
    include: { category: true, tags: true }
  });
  
  if (!transaction || transaction.userId !== userId) throw notFound('Transaction not found');
  return transaction;
};

export const updateTransaction = async (userId: string, id: string, data: UpdateTransactionInput, metadata: RequestMetadata) => {
  const uniqueTagIds = data.tagIds && data.tagIds.length > 0 ? [...new Set(data.tagIds)] : [];

  const [original, category, account, tags] = await Promise.all([
    getTransaction(userId, id),
    data.categoryId ? prisma.category.findUnique({ where: { id: data.categoryId } }) : Promise.resolve(null),
    data.accountId ? prisma.account.findUnique({ where: { id: data.accountId } }) : Promise.resolve(null),
    uniqueTagIds.length > 0
      ? prisma.tag.findMany({
          where: { id: { in: uniqueTagIds }, userId },
          select: { id: true },
        })
      : Promise.resolve([]),
  ]);

  if (data.categoryId && (!category || category.userId !== userId)) throw badRequest('Invalid category');
  if (data.accountId && (!account || account.userId !== userId)) throw badRequest('Invalid account');
  if (uniqueTagIds.length > 0 && tags.length !== uniqueTagIds.length) throw badRequest('Invalid tag');

  return prisma.$transaction(async (tx) => {
    // 1. Reverse the effect on original account if needed
    if (original.accountId) {
      const reverseAmt = original.type === 'INCOME' ? -Number(original.amount) : Number(original.amount);
      await tx.account.update({
        where: { id: original.accountId },
        data: { balance: { increment: reverseAmt } }
      });
    }

    // 2. Build the update params
    const _updateData: Prisma.TransactionUpdateInput = {
      title: data.title,
      amount: data.amount,
      type: data.type,
      date: data.date ? new Date(data.date) : undefined,
      notes: data.notes,
      ...(data.brandKey !== undefined ? { brandKey: normalizeBrandKey(data.brandKey) } : {}),
    };
    
    if (data.categoryId) _updateData.category = { connect: { id: data.categoryId } };
    if (data.accountId !== undefined) {
      if (data.accountId === null) {
        _updateData.account = { disconnect: true };
      } else {
        _updateData.account = { connect: { id: data.accountId } };
      }
    }

    if (data.tagIds) {
      _updateData.tags = {
        set: data.tagIds.map(id => ({ id }))
      };
    }

    const updated = await tx.transaction.update({
      where: { id },
      data: _updateData,
      include: { category: true, tags: true }
    });

    // 3. Apply new effect to the target account
    if (updated.accountId) {
      const applyAmt = updated.type === 'INCOME' ? Number(updated.amount) : -Number(updated.amount);
      await tx.account.update({
        where: { id: updated.accountId },
        data: { balance: { increment: applyAmt } }
      });
    }

    await createAuditLog({
      userId,
      action: 'TRANSACTION_UPDATED',
      entityType: 'Transaction',
      entityId: updated.id,
      ...metadata,
      metadata: {
        previousAccountId: original.accountId,
        accountId: updated.accountId,
        previousAmount: original.amount.toString(),
        amount: updated.amount.toString(),
        previousType: original.type,
        type: updated.type,
      },
    }, tx);

    return updated;
  });
};

export const deleteTransaction = async (userId: string, id: string, metadata: RequestMetadata) => {
  const original = await getTransaction(userId, id);
  
  await prisma.$transaction(async (tx) => {
    if (original.accountId) {
      const reverseAmt = original.type === 'INCOME' ? -Number(original.amount) : Number(original.amount);
      await tx.account.update({
        where: { id: original.accountId },
        data: { balance: { increment: reverseAmt } }
      });
    }
    await tx.transaction.delete({ where: { id } });
    await createAuditLog({
      userId,
      action: 'TRANSACTION_DELETED',
      entityType: 'Transaction',
      entityId: original.id,
      ...metadata,
      metadata: {
        accountId: original.accountId,
        categoryId: original.categoryId,
        type: original.type,
        amount: original.amount.toString(),
      },
    }, tx);
  });
};

export const parseWithOfflineAlgorithm = (
  cleanInput: string,
  categories: Array<{ id: string; name: string; color: string; icon: string }>,
  accounts: Array<{ id: string; name: string; type: string }>,
  currency = 'LKR',
) => {
  const lowerInput = cleanInput.toLowerCase();
  let amountScore = 0;
  let categoryScore = 0;
  let typeScore = 0;
  let titleScore = 0;

  // A. Extract Amount (Supports LKR, Rs, $, €, 3000/=, 3000/-, 400k, 12,500.00, 6500)
  let amount = 0;
  const amountMatch = cleanInput.match(
    /(?:(?:lkr|rs|usd|\$|€|£)\.?\s*)?([0-9]+k\b|[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)(?:\/=|\/-\b|\b)/i,
  );
  if (amountMatch) {
    const rawNum = amountMatch[1].toLowerCase().replace(/,/g, '');
    if (rawNum.endsWith('k')) {
      amount = parseFloat(rawNum.replace('k', '')) * 1000;
    } else {
      amount = parseFloat(rawNum);
    }
    if (amount > 0) {
      amountScore = 0.35;
    }
  }

  // B. Determine Type (INCOME vs EXPENSE)
  const incomeKeywords =
    /\b(salary|income|earned|received|got paid|deposit|freelance|dividend|bonus|allowance|refund|cashback|reimbursed|pocket money|gift)\b/i;
  const transferInPattern =
    /\b(got money|received money|money from|sent me|paid me|transfer from|transferred from|from mom|from dad|from parents)\b/i;
  const expenseKeywords =
    /\b(spent|paid|bought|cost|fee|bill|recharge|order|subscription)\b/i;

  const isIncome = incomeKeywords.test(cleanInput) || transferInPattern.test(cleanInput);
  const isExplicitExpense = expenseKeywords.test(cleanInput);

  let type: 'INCOME' | 'EXPENSE' = 'EXPENSE';
  if (isIncome) {
    type = 'INCOME';
    typeScore = 0.20;
  } else if (isExplicitExpense) {
    type = 'EXPENSE';
    typeScore = 0.20;
  } else {
    type = 'EXPENSE';
    typeScore = 0.08; // default guess without explicit verb
  }

  // C. Extract Date
  let date = new Date();
  if (/\byesterday\b/i.test(cleanInput)) {
    date = addDays(date, -1);
  } else if (/\btomorrow\b/i.test(cleanInput)) {
    date = addDays(date, 1);
  }

  // D. Match Category
  let matchedCategory: (typeof categories)[0] | undefined;

  if (type === 'INCOME') {
    const isFamilyGift = /\b(mom|dad|parents|brother|sister|friend|gift|allowance|pocket)\b/i.test(cleanInput);
    if (isFamilyGift) {
      matchedCategory = categories.find((c) => /allowance|gift|family|pocket/i.test(c.name));
      if (matchedCategory) categoryScore = 0.35;
    }
    if (!matchedCategory) {
      matchedCategory = categories.find((c) => /income|salary|revenue|freelance|earnings/i.test(c.name));
      if (matchedCategory) categoryScore = 0.30;
    }
  } else {
    const keywordMap: Record<string, string[]> = {
      Food: [
        'keells',
        'keels',
        'cargills',
        'food city',
        'spar',
        'arpico',
        'glomark',
        'food',
        'groceries',
        'supermarket',
        'dinner',
        'lunch',
        'breakfast',
        'coffee',
        'cafe',
        'restaurant',
        'burger',
        'pizza',
        'bread',
        'eating outside',
        'snacks',
        'eat',
        'dining',
        'ice-cream',
        'ice cream',
        'bakery',
        'kottu',
        'short eats',
      ],
      Transportation: [
        'uber',
        'pickme',
        'pick me',
        'fuel',
        'petrol',
        'diesel',
        'taxi',
        'parking',
        'bus',
        'train',
        'transport',
        'shede',
        'shed',
        'ioc',
        'ceypetco',
      ],
      Utilities: [
        'electricity',
        'ceb',
        'water',
        'water board',
        'internet',
        'dialog',
        'mobitel',
        'slt',
        'airtel',
        'hutch',
        'wifi',
        'utility',
        'phone',
        'bill',
        'recharge',
      ],
      Housing: ['rent', 'lease', 'apartment', 'house', 'maintenance'],
      Subscriptions: [
        'netflix',
        'spotify',
        'prime',
        'apple',
        'youtube',
        'gym',
        'movie',
        'cinema',
        'game',
        'subscription',
      ],
      Healthcare: [
        'pharmacy',
        'medicine',
        'hospital',
        'doctor',
        'clinic',
        'dentist',
        'health',
        'asiri',
        'nawaloka',
        'lanka hospital',
        'hemass',
      ],
      Shopping: [
        'clothes',
        'shoes',
        'amazon',
        'daraz',
        'laptop',
        'phone',
        'gadget',
        'electronics',
        'fashion',
        'singer',
        'abans',
        'damro',
      ],
    };

    // Direct name match
    matchedCategory = categories.find((cat) => lowerInput.includes(cat.name.toLowerCase()));
    if (matchedCategory) {
      categoryScore = 0.35;
    } else {
      const categoryRegexMap: Record<string, RegExp> = {
        Food: /food|groceries|dining|restaurant|supermarket|market/i,
        Transportation: /transport|fuel|travel|taxi|vehicle/i,
        Utilities: /utility|utilities|bill|bills|electricity|water|telecom/i,
        Housing: /housing|rent|home|apartment/i,
        Subscriptions: /subscription|subscriptions|entertainment|streaming/i,
        Healthcare: /health|healthcare|medical|medicine|pharmacy/i,
        Shopping: /shopping|electronics|gadget|retail/i,
      };

      // Keyword dictionary match
      for (const [catName, keywords] of Object.entries(keywordMap)) {
        if (keywords.some((k) => lowerInput.includes(k))) {
          const pattern = categoryRegexMap[catName];
          matchedCategory = categories.find((c) =>
            pattern ? pattern.test(c.name) : c.name.toLowerCase().includes(catName.toLowerCase())
          );
          if (matchedCategory) {
            categoryScore = 0.30;
            break;
          }
        }
      }
    }
  }

  // Type-appropriate fallback if still not matched (categoryScore remains 0)
  if (!matchedCategory && categories.length > 0) {
    const incomeCategories = categories.filter((c) =>
      /income|salary|revenue|earnings|allowance|gift/i.test(c.name),
    );
    const expenseCategories = categories.filter(
      (c) => !/income|salary|revenue|earnings|allowance|gift/i.test(c.name),
    );
    if (type === 'INCOME') {
      matchedCategory = incomeCategories[0] || categories[0];
    } else {
      matchedCategory = expenseCategories[0] || categories[0];
    }
  }

  // E. Match Account
  let matchedAccount = accounts.find((acc) => lowerInput.includes(acc.name.toLowerCase()));
  if (!matchedAccount) {
    if (/\bcash\b/i.test(cleanInput)) {
      matchedAccount = accounts.find((a) => a.type === 'CASH');
    } else if (/\b(bank|card|credit|visa|mastercard)\b/i.test(cleanInput)) {
      matchedAccount = accounts.find((a) => ['BANK', 'CREDIT'].includes(a.type));
    }
  }
  if (!matchedAccount && accounts.length > 0) {
    matchedAccount = accounts.find((a) => ['BANK', 'CASH', 'WALLET'].includes(a.type)) || accounts[0];
  }

  // F. Extract Title / Merchant
  let title = '';

  const incomePersonMatch = cleanInput.match(
    /(?:got money|received money|money)\s+from\s+([a-zA-Z\s]+?)(?:\s+[0-9k,.]+|\s+for\s+([a-zA-Z\s]+)|$)/i,
  );
  if (incomePersonMatch && incomePersonMatch[1]) {
    const person = incomePersonMatch[1].trim();
    const reason = incomePersonMatch[2]?.trim();
    title = reason ? `${person} (${reason})` : `From ${person}`;
    titleScore = 0.10;
  }

  if (!title) {
    const merchantMatch = cleanInput.match(/\b(?:at|from)\s+([a-zA-Z0-9\s]+?)(?:\s+today|\s+yesterday|\s+[0-9]|$)/i);
    if (merchantMatch && merchantMatch[1]) {
      const candidate = merchantMatch[1].trim();
      if (candidate.length > 2 && !/^(lkr|rs|usd|cash|bank|card)$/i.test(candidate)) {
        title = candidate;
        titleScore = 0.08;
      }
    }
  }

  const testStr = (title || cleanInput).toLowerCase();
  if (/\b(keells|keels)\b/i.test(testStr)) {
    title = 'Keells';
    titleScore = 0.10;
  } else if (/\b(food city)\b/i.test(testStr)) {
    title = 'Cargills Food City';
    titleScore = 0.10;
  } else if (/\b(cargills)\b/i.test(testStr)) {
    title = 'Cargills';
    titleScore = 0.10;
  } else if (/\b(pickme|pick me)\b/i.test(testStr)) {
    title = 'PickMe';
    titleScore = 0.10;
  } else if (/\buber\b/i.test(testStr)) {
    title = 'Uber';
    titleScore = 0.10;
  } else if (/\bslt\b/i.test(testStr)) {
    title = 'SLT';
    titleScore = 0.10;
  } else if (/\bdialog\b/i.test(testStr)) {
    title = 'Dialog';
    titleScore = 0.10;
  } else if (/\bmobitel\b/i.test(testStr)) {
    title = 'Mobitel';
    titleScore = 0.10;
  } else if (/\bceb\b/i.test(testStr)) {
    title = 'CEB';
    titleScore = 0.10;
  } else if (/\bdaraz\b/i.test(testStr)) {
    title = 'Daraz';
    titleScore = 0.10;
  }

  if (!title) {
    title = cleanInput
      .replace(
        /(?:(?:lkr|rs|usd|\$|€|£)\.?\s*)?([0-9]+k\b|[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)(?:\/=|\/-\b|\b)/gi,
        '',
      )
      .replace(
        /\b(spent|paid|bought|got|added|today|yesterday|tomorrow|at|for|on|in|from|to|lkr|rs|usd|money)\b/gi,
        '',
      )
      .replace(/\s+/g, ' ')
      .trim();
    if (title.length >= 2) titleScore = 0.05;
  }

  if (!title || title.length < 2) {
    title = matchedCategory ? matchedCategory.name : type === 'INCOME' ? 'Income' : 'Expense';
  } else {
    title = title
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }

  const confidence = Math.min(1.0, Math.round((amountScore + categoryScore + typeScore + titleScore) * 100) / 100);

  return {
    title,
    amount: amount || 0,
    type,
    categoryId: matchedCategory?.id || '',
    categoryName: matchedCategory?.name || 'General',
    categoryColor: matchedCategory?.color || '#3b82f6',
    categoryIcon: matchedCategory?.icon || 'receipt',
    accountId: matchedAccount?.id,
    accountName: matchedAccount?.name,
    date: date.toISOString().split('T')[0],
    currency,
    rawText: cleanInput,
    source: 'algorithm' as const,
    confidence,
  };
};

export const smartParseTransaction = async (userId: string, input: string) => {
  const cleanInput = input.trim();
  const [categories, accounts, user] = await Promise.all([
    prisma.category.findMany({ where: { userId } }),
    prisma.account.findMany({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { currency: true } }),
  ]);
  const currency = user?.currency || 'USD';

  // ── Step 1: Run the fast local offline algorithm ──
  const offlineParsed = parseWithOfflineAlgorithm(cleanInput, categories, accounts, currency);

  // ── Step 2: Check Confidence Score threshold (Confidence >= 0.85) ──
  // If the local algorithm is confident (amount found, category recognized, entity identified),
  // return immediately with zero network latency and zero LLM cost!
  if (offlineParsed.amount > 0 && offlineParsed.confidence >= 0.85) {
    return offlineParsed;
  }

  // ── Step 3: Confidence < 0.85 -> Escalate to Google Gemini AI ──
  // Disambiguate complex, messy, or slang inputs using Google Gemini 2.5 Flash
  const apiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (apiKey && apiKey.trim() !== '') {
    const geminiResult = await parseWithGemini(cleanInput, categories, accounts, currency);
    if (geminiResult && geminiResult.amount > 0) {
      const matchedCategory = categories.find(
        (c) => c.name.toLowerCase() === geminiResult.categoryName.toLowerCase(),
      ) || categories.find(
        (c) =>
          c.name.toLowerCase().includes(geminiResult.categoryName.toLowerCase()) ||
          geminiResult.categoryName.toLowerCase().includes(c.name.toLowerCase()),
      );

      let matchedAccount;
      if (geminiResult.accountName) {
        matchedAccount = accounts.find((a) =>
          a.name.toLowerCase().includes(geminiResult.accountName!.toLowerCase()),
        );
      }

      const fallbackCat = geminiResult.type === 'INCOME'
        ? categories.find((c) => /income|salary|allowance|gift/i.test(c.name)) || categories[0]
        : categories.find((c) => !/income|salary|allowance|gift/i.test(c.name)) || categories[0];

      const category = matchedCategory || fallbackCat;
      const account = matchedAccount || accounts[0];

      return {
        title: geminiResult.title,
        amount: geminiResult.amount,
        type: geminiResult.type,
        categoryId: category?.id || '',
        categoryName: category?.name || 'General',
        categoryColor: category?.color || '#3b82f6',
        categoryIcon: category?.icon || 'receipt',
        accountId: account?.id,
        accountName: account?.name,
        date: geminiResult.date || new Date().toISOString().split('T')[0],
        currency,
        rawText: cleanInput,
        source: 'gemini' as const,
        confidence: geminiResult.confidence || 0.98,
      };
    }
  }

  // Fallback: return offline algorithm result if Gemini is not configured or offline
  return offlineParsed;
};

export const executeAiCommand = async (userId: string, command: string, metadata: RequestMetadata) => {
  const clean = command.trim();
  const lower = clean.toLowerCase();

  const isQuery =
    /^(how much|what did i spend|total spent|how much left|what is my)/i.test(lower) || lower.includes('how much');

  if (isQuery) {
    const now = new Date();
    const startOfMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
    const endOfMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999));

    const categories = await prisma.category.findMany({ where: { userId } });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { currency: true } });
    const currency = user?.currency || 'USD';

    let targetCategory = categories.find((c) => lower.includes(c.name.toLowerCase()));
    if (!targetCategory) {
      if (lower.includes('eat') || lower.includes('food') || lower.includes('outside') || lower.includes('dining')) {
        targetCategory = categories.find((c) => /food|dining|restaurant|groceries/i.test(c.name));
      } else if (
        lower.includes('fuel') ||
        lower.includes('petrol') ||
        lower.includes('transport') ||
        lower.includes('uber')
      ) {
        targetCategory = categories.find((c) => /transport|fuel|travel/i.test(c.name));
      }
    }

    if (targetCategory) {
      const expenses = await prisma.transaction.findMany({
        where: {
          userId,
          categoryId: targetCategory.id,
          type: 'EXPENSE',
          date: { gte: startOfMonth, lte: endOfMonth },
        },
      });

      const total = expenses.reduce((s, t) => s + Number(t.amount), 0);
      const count = expenses.length;

      return {
        success: true,
        action: 'QUERY',
        category: targetCategory.name,
        total,
        count,
        currency,
        message: `You have spent ${currency} ${total.toLocaleString()} across ${count} transaction${count === 1 ? '' : 's'} on ${targetCategory.name} this month.`,
      };
    } else {
      const expenses = await prisma.transaction.findMany({
        where: {
          userId,
          type: 'EXPENSE',
          date: { gte: startOfMonth, lte: endOfMonth },
        },
      });
      const total = expenses.reduce((s, t) => s + Number(t.amount), 0);
      return {
        success: true,
        action: 'QUERY',
        total,
        count: expenses.length,
        currency,
        message: `Your total spending this month is ${currency} ${total.toLocaleString()} across ${expenses.length} transactions.`,
      };
    }
  }

  const parsed = await smartParseTransaction(userId, clean);
  if (!parsed.amount || parsed.amount <= 0) {
    throw badRequest('Could not recognize amount. Please specify an amount, e.g. "Spent 6500 at Cargills"');
  }
  if (!parsed.categoryId) {
    throw badRequest('No category available for this transaction.');
  }

  const created = await createTransaction(
    userId,
    {
      title: parsed.title,
      amount: parsed.amount,
      type: parsed.type,
      categoryId: parsed.categoryId,
      accountId: parsed.accountId,
      date: new Date(parsed.date).toISOString(),
      notes: `Quick captured: "${clean}"`,
    },
    metadata,
  );

  return {
    success: true,
    action: 'CREATE_TRANSACTION',
    message: `Added ${parsed.currency} ${parsed.amount.toLocaleString()} → ${parsed.categoryName} → ${parsed.title}`,
    transaction: created,
    parsed,
  };
};

// ─── Bill Receipt Scanning & Bank SMS Parsing ─────────────────────────────────

export interface BillReceiptItem {
  name: string;
  quantity: number;
  unitPrice?: number;
  totalPrice: number;
}

export interface BillScanResult {
  title: string;
  merchant: string;
  amount: number;
  type: 'EXPENSE';
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  categoryIcon: string;
  accountId?: string;
  accountName?: string;
  date: string;
  currency: string;
  items: BillReceiptItem[];
  subtotal?: number;
  tax?: number;
  discount?: number;
  notes: string;
  rawText: string;
  source: 'gemini' | 'algorithm';
  confidence: number;
}

const roundMoney = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const ALLOWED_RECEIPT_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export const validateImageMagicBytes = (buffer: Buffer, mimeType: string): boolean => {
  if (!ALLOWED_RECEIPT_MIME_TYPES.has(mimeType)) return false;
  if (mimeType === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
};

export const formatReceiptNotes = (params: {
  merchant: string;
  items: BillReceiptItem[];
  subtotal?: number;
  tax?: number;
  discount?: number;
}): string => {
  const parts: string[] = [];
  if (params.items.length > 0) {
    const itemSummaries = params.items
      .slice(0, 12)
      .map((item) => `${item.name} x${item.quantity} (${item.totalPrice.toFixed(2)})`);
    const suffix = params.items.length > 12 ? ` (+${params.items.length - 12} more)` : '';
    parts.push(`Items: ${itemSummaries.join(', ')}${suffix}`);
  }
  if (params.subtotal !== undefined && params.subtotal > 0) {
    parts.push(`Subtotal: ${params.subtotal.toFixed(2)}`);
  }
  if (params.tax !== undefined && params.tax > 0) {
    parts.push(`Tax: ${params.tax.toFixed(2)}`);
  }
  if (params.discount !== undefined && params.discount > 0) {
    parts.push(`Discount: ${params.discount.toFixed(2)}`);
  }
  if (parts.length === 0) {
    return `Receipt from ${params.merchant}`;
  }
  return parts.join(' | ');
};

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const extractReceiptDate = (text: string): { date: string; matched: boolean } => {
  const isoMatch = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        date: new Date(Date.UTC(y, m - 1, d)).toISOString().split('T')[0],
        matched: true,
      };
    }
  }

  const dmyMatch = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        date: new Date(Date.UTC(y, m - 1, d)).toISOString().split('T')[0],
        matched: true,
      };
    }
  }

  const monthNameMatch = text.match(/\b(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]+(20\d{2})\b/);
  if (monthNameMatch) {
    const d = Number(monthNameMatch[1]);
    const monKey = monthNameMatch[2].slice(0, 3).toLowerCase();
    const y = Number(monthNameMatch[3]);
    if (monKey in MONTH_MAP && d >= 1 && d <= 31) {
      return {
        date: new Date(Date.UTC(y, MONTH_MAP[monKey], d)).toISOString().split('T')[0],
        matched: true,
      };
    }
  }

  return {
    date: new Date().toISOString().split('T')[0],
    matched: false,
  };
};

const parseMoneyValue = (raw: string): number | undefined => {
  const cleaned = raw.replace(/,/g, '').replace(/\/[=-]/g, '').trim();
  const val = Number.parseFloat(cleaned);
  return Number.isFinite(val) && val > 0 ? roundMoney(val) : undefined;
};

const resolveCategoryAndAccount = (params: {
  categories: Array<{ id: string; name: string; color: string; icon: string }>;
  accounts: Array<{ id: string; name: string; type: string }>;
  type: 'INCOME' | 'EXPENSE';
  categoryHint?: string;
  textForMatch: string;
  accountHint?: string;
  explicitAccountId?: string;
}) => {
  const {
    categories,
    accounts,
    type,
    categoryHint,
    textForMatch,
    accountHint,
    explicitAccountId,
  } = params;

  const lowerText = textForMatch.toLowerCase();
  let matchedCategory: (typeof categories)[0] | undefined;
  let categoryMatchedConfidently = false;

  if (categoryHint) {
    matchedCategory =
      categories.find((c) => c.name.toLowerCase() === categoryHint.toLowerCase()) ||
      categories.find(
        (c) =>
          c.name.toLowerCase().includes(categoryHint.toLowerCase()) ||
          categoryHint.toLowerCase().includes(c.name.toLowerCase()),
      );
    if (matchedCategory) categoryMatchedConfidently = true;
  }

  if (!matchedCategory) {
    const offlineGuess = parseWithOfflineAlgorithm(
      `${type === 'INCOME' ? 'received' : 'spent'} 100 ${textForMatch}`,
      categories,
      accounts,
    );
    if (offlineGuess.categoryId && offlineGuess.confidence >= 0.7) {
      matchedCategory = categories.find((c) => c.id === offlineGuess.categoryId);
      if (matchedCategory) categoryMatchedConfidently = true;
    }
  }

  if (!matchedCategory && categories.length > 0) {
    matchedCategory =
      type === 'INCOME'
        ? categories.find((c) => /income|salary|allowance|gift/i.test(c.name)) || categories[0]
        : categories.find((c) => !/income|salary|allowance|gift/i.test(c.name)) || categories[0];
  }

  let matchedAccount: (typeof accounts)[0] | undefined;
  if (explicitAccountId) {
    matchedAccount = accounts.find((a) => a.id === explicitAccountId);
  }
  if (!matchedAccount && accountHint) {
    matchedAccount = accounts.find(
      (a) =>
        a.name.toLowerCase().includes(accountHint.toLowerCase()) ||
        accountHint.toLowerCase().includes(a.name.toLowerCase()),
    );
  }
  if (!matchedAccount) {
    matchedAccount = accounts.find((a) => lowerText.includes(a.name.toLowerCase()));
  }
  if (!matchedAccount) {
    if (/\bcash\b/i.test(textForMatch)) {
      matchedAccount = accounts.find((a) => a.type === 'CASH');
    } else if (/\b(visa|mastercard|card|credit|pos|debit)\b/i.test(textForMatch)) {
      matchedAccount = accounts.find((a) => ['CREDIT', 'BANK'].includes(a.type));
    }
  }
  if (!matchedAccount && accounts.length > 0) {
    matchedAccount = accounts.find((a) => ['BANK', 'CASH', 'WALLET'].includes(a.type)) || accounts[0];
  }

  return { matchedCategory, matchedAccount, categoryMatchedConfidently };
};

export const parseReceiptTextOffline = (
  rawText: string,
  categories: Array<{ id: string; name: string; color: string; icon: string }>,
  accounts: Array<{ id: string; name: string; type: string }>,
  currency = 'LKR',
  explicitAccountId?: string,
): BillScanResult => {
  const cleanText = rawText.trim();
  const lines = cleanText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const knownMerchants: Array<{ pattern: RegExp; name: string; categoryHint: string }> = [
    { pattern: /\bkeells(?:\s+super)?\b|\bkeels\b/i, name: 'Keells Super', categoryHint: 'Food' },
    { pattern: /\bcargills\s+food\s+city\b|\bfood\s+city\b|\bcargills\b/i, name: 'Cargills Food City', categoryHint: 'Food' },
    { pattern: /\barpico\b/i, name: 'Arpico Supercentre', categoryHint: 'Food' },
    { pattern: /\bspar\b/i, name: 'SPAR Supermarket', categoryHint: 'Food' },
    { pattern: /\bglomark\b/i, name: 'Glomark', categoryHint: 'Food' },
    { pattern: /\blaugfs\b|\blaughs\b/i, name: 'LAUGFS Super', categoryHint: 'Food' },
    { pattern: /\bhealthguard\b|\bosu\s*sala\b|\bpharmacy\b/i, name: 'Pharmacy', categoryHint: 'Healthcare' },
    { pattern: /\bpizza\s*hut\b|\bkfc\b|\bmcdonald/i, name: 'Restaurant', categoryHint: 'Food' },
    { pattern: /\bsinger\b|\babans\b|\bdamro\b|\bodell\b/i, name: 'Retail Store', categoryHint: 'Shopping' },
  ];

  let merchant = '';
  let merchantCategoryHint: string | undefined;
  let merchantMatched = false;

  for (const known of knownMerchants) {
    if (known.pattern.test(cleanText)) {
      merchant = known.name;
      merchantCategoryHint = known.categoryHint;
      merchantMatched = true;
      break;
    }
  }

  if (!merchant) {
    const headerCandidate = lines.find(
      (line) =>
        /[a-zA-Z]{3,}/.test(line) &&
        !/^(tax\s*invoice|invoice|receipt|cash\s*receipt|tel|phone|date|time|bill|welcome|thank\s*you|qty|item)/i.test(
          line,
        ) &&
        !/^[-=*_]+$/.test(line),
    );
    if (headerCandidate) {
      merchant = headerCandidate.replace(/\s{2,}.*$/, '').trim().slice(0, 60);
      merchantMatched = true;
    } else {
      merchant = 'Receipt Expense';
    }
  }

  const { date, matched: dateMatched } = extractReceiptDate(cleanText);

  let subtotal: number | undefined;
  let tax: number | undefined;
  let discount: number | undefined;
  let grandTotal: number | undefined;
  let fallbackTotal: number | undefined;

  const items: BillReceiptItem[] = [];

  const summaryLineSkip =
    /^(?:sub[\s-]*total|grand\s*total|net\s*total|amount\s*due|total\s*due|balance\s*due|total|tax|vat|gst|nbt|service\s*charge|discount|disc|savings|cash|change|card|visa|mastercard|paid|balance|tel|phone|fax|date|time|invoice|receipt|cashier|thank|welcome|qty|item)/i;

  for (const line of lines) {
    if (/^[-=*_\s]+$/.test(line)) continue;

    if (/\b(?:sub[\s-]*total)\b/i.test(line)) {
      const m = line.match(/([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*$/);
      if (m) subtotal = parseMoneyValue(m[1]);
      continue;
    }

    if (/\b(?:discount|total\s*savings|savings|disc)\b/i.test(line)) {
      const m = line.match(/-?([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*$/);
      if (m) discount = parseMoneyValue(m[1]);
      continue;
    }

    if (
      /\b(?:tax|vat|gst|nbt|service\s*charge)\b/i.test(line) &&
      !/\b(?:tax\s*invoice|vat\s*(?:no|reg|#))\b/i.test(line)
    ) {
      const m = line.match(/([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*$/);
      if (m) tax = parseMoneyValue(m[1]);
      continue;
    }

    if (/\b(?:grand\s*total|net\s*total|amount\s*due|total\s*due|balance\s*due|net\s*amount|total\s*payable)\b/i.test(line)) {
      const m = line.match(/([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*$/);
      if (m) grandTotal = parseMoneyValue(m[1]);
      continue;
    }

    if (
      /^(?:total|net|bill\s*total)\b/i.test(line) &&
      !/\b(?:items|qty|quantity|savings|discount)\b/i.test(line)
    ) {
      const m = line.match(/([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*$/);
      if (m) fallbackTotal = parseMoneyValue(m[1]);
      continue;
    }

    if (summaryLineSkip.test(line)) continue;

    // Pattern 1: "Item Name   2 x 160.00   320.00" or "Item Name   2 * 160.00   320.00"
    const qtyUnitTotalMatch = line.match(
      /^(.+?)\s+(\d+(?:\.\d+)?)\s*[xX*]\s*([0-9,]+(?:\.[0-9]{1,2})?)\s+(?:(?:lkr|rs\.?|usd|\$)\s*)?([0-9,]+(?:\.[0-9]{1,2})?)\s*$/i,
    );
    if (qtyUnitTotalMatch) {
      const name = qtyUnitTotalMatch[1].trim();
      const quantity = Number.parseFloat(qtyUnitTotalMatch[2]);
      const unitPrice = parseMoneyValue(qtyUnitTotalMatch[3]);
      const totalPrice = parseMoneyValue(qtyUnitTotalMatch[4]);
      if (name && quantity > 0 && totalPrice) {
        items.push({ name, quantity, unitPrice, totalPrice });
        continue;
      }
    }

    // Pattern 2: "Item Name   x2   320.00" or "Item Name (x2)   320.00"
    const xQtyTotalMatch = line.match(
      /^(.+?)\s+\(?[xX](\d+(?:\.\d+)?)\)?\s+(?:(?:lkr|rs\.?|usd|\$)\s*)?([0-9,]+(?:\.[0-9]{1,2})?)\s*$/i,
    );
    if (xQtyTotalMatch) {
      const name = xQtyTotalMatch[1].trim();
      const quantity = Number.parseFloat(xQtyTotalMatch[2]);
      const totalPrice = parseMoneyValue(xQtyTotalMatch[3]);
      if (name && quantity > 0 && totalPrice) {
        items.push({
          name,
          quantity,
          unitPrice: roundMoney(totalPrice / quantity),
          totalPrice,
        });
        continue;
      }
    }

    // Pattern 3: "2 x Item Name   320.00"
    const leadingQtyMatch = line.match(
      /^(\d+(?:\.\d+)?)\s*[xX*]\s+(.+?)\s+(?:(?:lkr|rs\.?|usd|\$)\s*)?([0-9,]+(?:\.[0-9]{1,2})?)\s*$/i,
    );
    if (leadingQtyMatch) {
      const quantity = Number.parseFloat(leadingQtyMatch[1]);
      const name = leadingQtyMatch[2].trim();
      const totalPrice = parseMoneyValue(leadingQtyMatch[3]);
      if (name && quantity > 0 && totalPrice) {
        items.push({
          name,
          quantity,
          unitPrice: roundMoney(totalPrice / quantity),
          totalPrice,
        });
        continue;
      }
    }

    // Pattern 4: "Item Name    450.00" (require decimal or >= 2 whitespace separator so numbers in names don't falsely match)
    const simpleItemMatch = line.match(
      /^([A-Za-z][A-Za-z0-9\s\-./&()]+?)\s{2,}(?:(?:lkr|rs\.?|usd|\$)\s*)?([0-9]{1,3}(?:,[0-9]{3})*\.[0-9]{2}|[0-9]+\.[0-9]{2})\s*$/i,
    );
    if (simpleItemMatch) {
      const name = simpleItemMatch[1].trim();
      const totalPrice = parseMoneyValue(simpleItemMatch[2]);
      if (name && totalPrice && !summaryLineSkip.test(name)) {
        items.push({ name, quantity: 1, unitPrice: totalPrice, totalPrice });
        continue;
      }
    }

    // Pattern 5: "Item Name 450.00" (single space before explicit decimal price)
    const singleSpaceDecimalMatch = line.match(
      /^([A-Za-z][A-Za-z0-9\s\-./&()]{2,}?)\s+(?:(?:lkr|rs\.?|usd|\$)\s*)?([0-9]{1,3}(?:,[0-9]{3})*\.[0-9]{2}|[0-9]+\.[0-9]{2})\s*$/i,
    );
    if (singleSpaceDecimalMatch) {
      const name = singleSpaceDecimalMatch[1].trim();
      const totalPrice = parseMoneyValue(singleSpaceDecimalMatch[2]);
      if (name && totalPrice && !summaryLineSkip.test(name)) {
        items.push({ name, quantity: 1, unitPrice: totalPrice, totalPrice });
      }
    }
  }

  const explicitTotal = grandTotal ?? fallbackTotal;
  const itemsSum =
    items.length > 0 ? roundMoney(items.reduce((acc, item) => acc + item.totalPrice, 0)) : 0;
  const amount = explicitTotal ?? (itemsSum > 0 ? itemsSum : 0);

  const { matchedCategory, matchedAccount } = resolveCategoryAndAccount({
    categories,
    accounts,
    type: 'EXPENSE',
    categoryHint: merchantCategoryHint,
    textForMatch: `${merchant} ${cleanText}`,
    explicitAccountId,
  });

  let confidence = 0;
  if (merchantMatched) confidence += 0.25;
  if (explicitTotal && explicitTotal > 0) confidence += 0.35;
  else if (itemsSum > 0) confidence += 0.25;
  if (items.length > 0) confidence += 0.2;
  if (matchedCategory) confidence += 0.15;
  if (dateMatched) confidence += 0.05;
  confidence = Math.min(1, Math.round(confidence * 100) / 100);

  return {
    title: merchant,
    merchant,
    amount,
    type: 'EXPENSE',
    categoryId: matchedCategory?.id || '',
    categoryName: matchedCategory?.name || 'General',
    categoryColor: matchedCategory?.color || '#3b82f6',
    categoryIcon: matchedCategory?.icon || 'receipt',
    accountId: matchedAccount?.id,
    accountName: matchedAccount?.name,
    date,
    currency,
    items,
    subtotal,
    tax,
    discount,
    notes: formatReceiptNotes({ merchant, items, subtotal, tax, discount }),
    rawText: cleanText,
    source: 'algorithm',
    confidence,
  };
};

export const parseBillReceipt = async (
  userId: string,
  input: {
    imageBuffer?: Buffer;
    mimeType?: string;
    rawText?: string;
    accountId?: string;
  },
): Promise<BillScanResult> => {
  if (input.accountId) {
    const account = await prisma.account.findUnique({ where: { id: input.accountId } });
    if (!account || account.userId !== userId) {
      throw badRequest('Invalid account');
    }
  }

  if (input.imageBuffer) {
    if (input.imageBuffer.length === 0) {
      throw badRequest('Receipt image is empty');
    }
    if (input.imageBuffer.length > 10 * 1024 * 1024) {
      throw badRequest('Receipt image must be 10 MB or smaller');
    }
    if (!input.mimeType || !validateImageMagicBytes(input.imageBuffer, input.mimeType)) {
      throw badRequest('Unsupported or invalid receipt image. Only valid JPEG, PNG, and WebP images are supported.');
    }
  }

  const [categories, accounts, user] = await Promise.all([
    prisma.category.findMany({ where: { userId } }),
    prisma.account.findMany({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { currency: true } }),
  ]);
  const currency = user?.currency || 'LKR';

  const cleanRawText = input.rawText?.trim();
  const offline = cleanRawText
    ? parseReceiptTextOffline(cleanRawText, categories, accounts, currency, input.accountId)
    : null;

  const shouldCallGemini = Boolean(input.imageBuffer) || Boolean(offline && offline.confidence < 0.85);

  if (shouldCallGemini) {
    const geminiResult = await parseReceiptWithGemini({
      imageBase64: input.imageBuffer ? input.imageBuffer.toString('base64') : undefined,
      mimeType: input.mimeType,
      rawText: cleanRawText,
      categories,
      accounts,
      currency,
    });

    if (geminiResult && geminiResult.total > 0) {
      const { matchedCategory, matchedAccount } = resolveCategoryAndAccount({
        categories,
        accounts,
        type: 'EXPENSE',
        categoryHint: geminiResult.categoryName,
        textForMatch: `${geminiResult.merchant} ${geminiResult.rawText || cleanRawText || ''}`,
        accountHint: geminiResult.accountName,
        explicitAccountId: input.accountId,
      });

      const items: BillReceiptItem[] = (geminiResult.items || []).map((item) => ({
        name: item.name,
        quantity: item.quantity > 0 ? item.quantity : 1,
        unitPrice: item.unitPrice,
        totalPrice: roundMoney(item.totalPrice),
      }));

      return {
        title: geminiResult.merchant,
        merchant: geminiResult.merchant,
        amount: roundMoney(geminiResult.total),
        type: 'EXPENSE',
        categoryId: matchedCategory?.id || '',
        categoryName: matchedCategory?.name || 'General',
        categoryColor: matchedCategory?.color || '#3b82f6',
        categoryIcon: matchedCategory?.icon || 'receipt',
        accountId: matchedAccount?.id,
        accountName: matchedAccount?.name,
        date: geminiResult.date || new Date().toISOString().split('T')[0],
        currency,
        items,
        subtotal: geminiResult.subtotal,
        tax: geminiResult.tax,
        discount: geminiResult.discount,
        notes: formatReceiptNotes({
          merchant: geminiResult.merchant,
          items,
          subtotal: geminiResult.subtotal,
          tax: geminiResult.tax,
          discount: geminiResult.discount,
        }),
        rawText: geminiResult.rawText || cleanRawText || geminiResult.merchant,
        source: 'gemini',
        confidence: geminiResult.confidence || 0.95,
      };
    }
  }

  if (offline && offline.amount > 0) {
    return offline;
  }

  throw badRequest(
    'Could not parse receipt details. Please upload a clearer receipt image or paste the receipt text.',
  );
};

// ─── Bank / Transaction SMS Parsing ──────────────────────────────────────────

const KNOWN_FINANCIAL_SENDER_PATTERNS: RegExp[] = [
  /^boc(?:online|sms|alert)?$/i,
  /^sampath(?:txn|bank|alert)?$/i,
  /^dfcc(?:\s*bank)?$/i,
  /^hnb(?:\s*bank)?$/i,
  /^com(?:bank|mercial(?:\s*bank)?)$/i,
  /^seylan(?:\s*bank)?$/i,
  /^ndb(?:\s*bank)?$/i,
  /^ntb(?:\s*bank)?$/i,
  /^peoples(?:\s*bank)?$/i,
  /^pabc$/i,
  /^pan\s*asia/i,
  /^cargills(?:\s*bank)?$/i,
  /^union\s*bank$/i,
  /^hsbc$/i,
  /^scb$/i,
  /^amex$/i,
  /^frimi$/i,
  /^genie$/i,
  /^koko$/i,
  /^mintpay$/i,
  /^softlogic\s*fd$/i,
  /^dialog\s*bill$/i,
  /^edl(?:\s*e-?bill)?$/i,
  /^slt(?:-|\s*)?mobitel$/i,
  /^uber\s*rides$/i,
  /^pickme$/i,
  /^quicknaya$/i,
  /^fastloanlk$/i,
  /^trustloanlk$/i,
];

const BLOCKED_SENDER_PATTERN = /(?:otp|promo|dialog4u|marketing|ads)$/i;

export const isKnownFinancialSender = (sender: string): boolean => {
  const clean = sender.trim();
  if (!clean || BLOCKED_SENDER_PATTERN.test(clean)) return false;
  return KNOWN_FINANCIAL_SENDER_PATTERNS.some((pattern) => pattern.test(clean));
};

export const isTransactionalSms = (
  sender: string,
  rawMessage: string,
): { isTransactional: boolean; reason?: string } => {
  const msg = rawMessage.trim();
  if (!msg) {
    return { isTransactional: false, reason: 'Empty SMS message' };
  }

  const cleanSender = sender.trim();
  if (cleanSender && /(?:^|\b)otp\b|otp$/i.test(cleanSender)) {
    return { isTransactional: false, reason: 'OTP sender blocked' };
  }
  if (cleanSender && /(?:promo|dialog4u)$/i.test(cleanSender)) {
    return { isTransactional: false, reason: 'Promotional sender blocked' };
  }

  const otpPattern =
    /\b(otp|one[\s-]?time[\s-]?(?:password|passcode|pin)|verification\s+code|auth(?:entication)?\s+code|security\s+code|do\s+not\s+share|never\s+share\s+(?:this|your)\s+(?:code|otp|pin))\b/i;
  if (otpPattern.test(msg)) {
    return { isTransactional: false, reason: 'OTP or verification SMS' };
  }

  const debitCreditVerbPattern =
    /\b(debited|debit|credited|credit|spent|spend|purchase|purchased|withdrawn|withdrawal|paid|payment|charged|deposited|deposit|received|salary|payroll|bonus|allowance|remittance|dividend|refund|refunded|sent\s+to|transferred|inward|outward|pos\s+txn|atm\s+wdl|auto-?debit|subscription|renewed|billed|standing\s+order|emi|installment|repaid|repayment|matured|interest\s+credited|\bdr\.?\b|\bcr\.?\b)\b/i;

  const promoPattern =
    /\b(offer|win|discount|cashback\s+promo|apply\s+now|pre-?approved|eligible|voucher|up\s+to\s+\d+%|enjoy\s+\d+%)\b/i;
  if (promoPattern.test(msg) && !debitCreditVerbPattern.test(msg)) {
    return { isTransactional: false, reason: 'Promotional or marketing SMS' };
  }

  const pureBalancePattern =
    /\b(available\s+bal(?:ance)?|current\s+bal(?:ance)?|a\/c\s+bal(?:ance)?)\b/i;
  if (pureBalancePattern.test(msg) && !debitCreditVerbPattern.test(msg)) {
    return { isTransactional: false, reason: 'Balance inquiry SMS' };
  }

  const amountPattern =
    /(?:lkr|rs\.?|usd|\$|€|£)\s*[0-9,]+(?:\.[0-9]{1,2})?|[0-9,]+(?:\.[0-9]{1,2})?\s*(?:\/=|\/-|lkr|rs\.?|usd)/i;

  if (!debitCreditVerbPattern.test(msg) && !amountPattern.test(msg)) {
    return { isTransactional: false, reason: 'No financial transaction detected' };
  }

  if (!debitCreditVerbPattern.test(msg)) {
    return { isTransactional: false, reason: 'No debit or credit event detected' };
  }

  return { isTransactional: true };
};

export interface BankSmsParsedResult {
  isTransactional: true;
  isKnownSender: boolean;
  title: string;
  merchant?: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  categoryId: string;
  categoryName: string;
  accountId?: string;
  accountName?: string;
  bankReference?: string;
  date: string;
  currency: string;
  parseSource: 'ALGORITHM' | 'GEMINI';
  confidence: number;
}

export const parseBankSmsOffline = (
  sender: string,
  rawMessage: string,
  receivedAt: Date,
  categories: Array<{ id: string; name: string; color: string; icon: string }>,
  accounts: Array<{ id: string; name: string; type: string }>,
  defaultCurrency = 'LKR',
  explicitAccountId?: string,
): BankSmsParsedResult => {
  const msg = rawMessage.trim();

  // Remove balance trailing section when extracting the transaction amount so we don't pick Avl Bal
  const msgWithoutBalance = msg.replace(
    /\b(?:avl|avail(?:able)?|curr(?:ent)?|new)?\s*bal(?:ance)?\s*[:\-]?\s*(?:lkr|rs\.?|usd|\$|€|£)?\s*[0-9,]+(?:\.[0-9]{1,2})?/gi,
    '',
  );

  // Extract currency & amount
  let currency = defaultCurrency;
  let amount = 0;

  const currAmtMatch = msgWithoutBalance.match(
    /(?:^|[\s(])(LKR|Rs\.?|USD|EUR|GBP|\$|€|£)\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]{1,2}))?(?:\s*(?:\/=|\/-))?/i,
  );
  if (currAmtMatch) {
    const rawCurr = currAmtMatch[1].toUpperCase();
    if (rawCurr.startsWith('RS') || rawCurr === 'LKR') currency = 'LKR';
    else if (rawCurr === 'USD' || rawCurr === '$') currency = 'USD';
    else if (rawCurr === 'EUR' || rawCurr === '€') currency = 'EUR';
    else if (rawCurr === 'GBP' || rawCurr === '£') currency = 'GBP';

    const intPart = currAmtMatch[2].replace(/,/g, '');
    const decPart = currAmtMatch[3] ? `.${currAmtMatch[3]}` : '';
    amount = roundMoney(Number.parseFloat(`${intPart}${decPart}`));
  } else {
    const trailingMatch = msgWithoutBalance.match(
      /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]{1,2}))?\s*(?:\/=|\/-|LKR|Rs\.?|USD)/i,
    );
    if (trailingMatch) {
      const intPart = trailingMatch[1].replace(/,/g, '');
      const decPart = trailingMatch[2] ? `.${trailingMatch[2]}` : '';
      amount = roundMoney(Number.parseFloat(`${intPart}${decPart}`));
    }
  }

  // Determine INCOME vs EXPENSE
  const incomePattern =
    /\b(credited|credit\s+of|received|deposited|salary|payroll|bonus|allowance|remittance|dividend|interest\s+credited|matured|refund|refunded|inward|cashback|transfer(?:red)?\s+from)\b|\bCR\.?\b/i;
  const expensePattern =
    /\b(debited|debit\s+of|spent|purchase|purchased|pos|atm|withdrawn|withdrawal|paid|charged|sent\s+to|payment\s+to|bill\s+payment|auto-?debit|subscription|renewed|billed|emi|installment|standing\s+order|loan\s+repayment)\b|\bDR\.?\b/i;

  let type: 'INCOME' | 'EXPENSE' = 'EXPENSE';
  let typeConfidence = 0;
  if (incomePattern.test(msg) && !/\bdebited|spent|purchase|withdrawn\b/i.test(msg)) {
    type = 'INCOME';
    typeConfidence = 0.25;
  } else if (expensePattern.test(msg)) {
    type = 'EXPENSE';
    typeConfidence = 0.25;
  } else {
    typeConfidence = 0.1;
  }

  // Extract bankReference
  let bankReference: string | undefined;
  const refMatch = msg.match(
    /\b(?:ref(?:\s*(?:no|#|:))?|auth(?:\s*(?:code|:))?|trace(?:\s*(?:no|:))?|txn(?:\s*(?:id|#|:))?)\s*[:#-]?\s*([A-Z0-9-]{4,24})\b/i,
  );
  if (refMatch) {
    bankReference = refMatch[1];
  }

  // Extract merchant / counterparty
  let merchant = '';
  const merchantMatch = msg.match(
    /\b(?:at|to|from|for|merchant|pos)\s+([A-Za-z0-9][A-Za-z0-9\s&'.,\-/]{1,45}?)(?=\s+(?:on\s+\d|using\s+card|via\s+|with\s+card|avl\s+bal|avail|bal|ref|auth|trace|a\/c|card\s*\*|\*{2,}|\d{2}[/-]\d{2})|\.(?:\s|$)|;|$)/i,
  );
  if (merchantMatch && merchantMatch[1]) {
    const candidate = merchantMatch[1]
      .replace(/\*{2,}\d+/g, '')
      .replace(/\b(?:a\/c|xx+\d+)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (
      candidate.length >= 2 &&
      !/^(?:your|a\/c|account|card|lkr|rs|usd|\d+)$/i.test(candidate)
    ) {
      merchant = candidate;
    }
  }

  if (!merchant && /\bATM\b/i.test(msg)) {
    merchant = 'ATM Withdrawal';
  }

  const title = merchant
    ? merchant
        .split(' ')
        .map((w) => (w.length <= 3 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ')
    : type === 'INCOME'
      ? `${sender.trim()} Credit`
      : `${sender.trim()} Debit`;

  // Match account from sender + message
  const combinedBankHint = `${sender} ${msg}`;
  let matchedAccount: (typeof accounts)[0] | undefined;
  let accountMatchedConfidently = false;
  if (explicitAccountId) {
    matchedAccount = accounts.find((a) => a.id === explicitAccountId);
    if (matchedAccount) accountMatchedConfidently = true;
  }
  if (!matchedAccount) {
    matchedAccount = accounts.find((a) =>
      combinedBankHint.toLowerCase().includes(a.name.toLowerCase()),
    );
    if (matchedAccount) accountMatchedConfidently = true;
  }
  if (!matchedAccount) {
    const bankAliasPatterns: Array<{ pattern: RegExp; accountMatch: RegExp }> = [
      { pattern: /\b(combank|commercial\s*bank)\b/i, accountMatch: /combank|commercial|bank/i },
      { pattern: /\b(hnb|hatton)\b/i, accountMatch: /hnb|hatton|bank/i },
      { pattern: /\b(sampath)\b/i, accountMatch: /sampath|bank/i },
      { pattern: /\b(seylan)\b/i, accountMatch: /seylan|bank/i },
      { pattern: /\b(ndb)\b/i, accountMatch: /ndb|bank/i },
      { pattern: /\b(ntb|nations\s*trust)\b/i, accountMatch: /ntb|nations|bank/i },
      { pattern: /\b(boc|boconline|bank\s*of\s*ceylon)\b/i, accountMatch: /boc|ceylon|bank/i },
      { pattern: /\b(dfcc)\b/i, accountMatch: /dfcc|bank/i },
      { pattern: /\b(peoples\s*bank)\b/i, accountMatch: /peoples|bank/i },
      { pattern: /\b(frimi|genie|koko|mintpay|ez\s*cash|mcash)\b/i, accountMatch: /frimi|genie|koko|mintpay|wallet/i },
      { pattern: /\b(credit\s*card|visa|mastercard|card)\b/i, accountMatch: /card|credit/i },
    ];
    for (const alias of bankAliasPatterns) {
      if (alias.pattern.test(combinedBankHint)) {
        matchedAccount = accounts.find((a) => alias.accountMatch.test(a.name));
        if (matchedAccount) {
          accountMatchedConfidently = true;
          break;
        }
      }
    }
  }
  if (!matchedAccount) {
    if (/\b(credit\s*card|card\s*\*)/i.test(msg)) {
      matchedAccount = accounts.find((a) => a.type === 'CREDIT' || a.type === 'BANK');
    } else if (/\b(frimi|genie|wallet)\b/i.test(combinedBankHint)) {
      matchedAccount = accounts.find((a) => a.type === 'WALLET');
    } else {
      matchedAccount = accounts.find((a) => a.type === 'BANK') || accounts[0];
    }
  }

  // Match category
  const { matchedCategory, categoryMatchedConfidently } = resolveCategoryAndAccount({
    categories,
    accounts,
    type,
    textForMatch: `${title} ${merchant} ${msg}`,
  });

  const dateObj = extractReceiptDate(msg);
  const dateStr = dateObj.matched ? dateObj.date : receivedAt.toISOString().split('T')[0];

  const knownSender = isKnownFinancialSender(sender);

  let confidence = 0;
  if (amount > 0) confidence += 0.35;
  confidence += typeConfidence;
  if (knownSender) confidence += 0.1;
  if (merchant) confidence += 0.15;
  if (categoryMatchedConfidently) confidence += 0.15;
  if (accountMatchedConfidently) confidence += 0.05;
  if (bankReference) confidence += 0.05;
  confidence = Math.min(1, Math.round(confidence * 100) / 100);

  return {
    isTransactional: true,
    isKnownSender: knownSender,
    title,
    merchant: merchant || undefined,
    amount,
    type,
    categoryId: matchedCategory?.id || '',
    categoryName: matchedCategory?.name || 'General',
    accountId: matchedAccount?.id,
    accountName: matchedAccount?.name,
    bankReference,
    date: dateStr,
    currency,
    parseSource: 'ALGORITHM',
    confidence,
  };
};

export type BankSmsParseContext = {
  categories: Array<{ id: string; name: string; color: string; icon: string }>;
  accounts: Array<{ id: string; name: string; type: string }>;
  currency: string;
};

export const parseBankSms = async (
  userId: string,
  params: {
    sender: string;
    rawMessage: string;
    receivedAt?: Date;
    accountId?: string;
    context?: BankSmsParseContext;
  },
): Promise<
  | { isTransactional: false; reason: string }
  | BankSmsParsedResult
> => {
  const filter = isTransactionalSms(params.sender, params.rawMessage);
  if (!filter.isTransactional) {
    return { isTransactional: false, reason: filter.reason || 'Non-transactional SMS' };
  }

  const receivedAt = params.receivedAt ?? new Date();
  let categories: BankSmsParseContext['categories'];
  let accounts: BankSmsParseContext['accounts'];
  let currency: string;

  if (params.context) {
    categories = params.context.categories;
    accounts = params.context.accounts;
    currency = params.context.currency;
  } else {
    const [fetchedCategories, fetchedAccounts, user] = await Promise.all([
      prisma.category.findMany({ where: { userId } }),
      prisma.account.findMany({ where: { userId } }),
      prisma.user.findUnique({ where: { id: userId }, select: { currency: true } }),
    ]);
    categories = fetchedCategories;
    accounts = fetchedAccounts;
    currency = user?.currency || 'LKR';
  }

  const offline = parseBankSmsOffline(
    params.sender,
    params.rawMessage,
    receivedAt,
    categories,
    accounts,
    currency,
    params.accountId,
  );

  if (offline.amount > 0 && offline.confidence >= 0.85) {
    return offline;
  }

  const geminiResult = await parseBankSmsWithGemini({
    sender: params.sender,
    rawMessage: params.rawMessage,
    receivedAt: receivedAt.toISOString(),
    categories,
    accounts,
    currency,
  });

  if (geminiResult) {
    if (!geminiResult.isTransactional) {
      return { isTransactional: false, reason: 'Non-transactional SMS' };
    }
    if (geminiResult.amount > 0) {
      const { matchedCategory, matchedAccount } = resolveCategoryAndAccount({
        categories,
        accounts,
        type: geminiResult.type,
        categoryHint: geminiResult.categoryName,
        textForMatch: `${geminiResult.title} ${geminiResult.merchant || ''} ${params.rawMessage}`,
        accountHint: geminiResult.accountName,
        explicitAccountId: params.accountId,
      });

      return {
        isTransactional: true,
        isKnownSender: isKnownFinancialSender(params.sender),
        title: geminiResult.title,
        merchant: geminiResult.merchant,
        amount: roundMoney(geminiResult.amount),
        type: geminiResult.type,
        categoryId: matchedCategory?.id || '',
        categoryName: matchedCategory?.name || 'General',
        accountId: matchedAccount?.id,
        accountName: matchedAccount?.name,
        bankReference: geminiResult.bankReference || offline.bankReference,
        date: geminiResult.date || offline.date,
        currency: geminiResult.currency || currency,
        parseSource: 'GEMINI',
        confidence: geminiResult.confidence || 0.92,
      };
    }
  }

  if (offline.amount > 0) {
    return offline;
  }

  return { isTransactional: false, reason: 'Could not extract transaction amount from SMS' };
};

