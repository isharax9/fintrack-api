import { env } from '../config/env';

export interface GeminiParsedTransaction {
  title: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  categoryName: string;
  accountName?: string;
  date: string;
  confidence: number;
}

export interface GeminiParsedReceiptItem {
  name: string;
  quantity: number;
  unitPrice?: number;
  totalPrice: number;
}

export interface GeminiParsedReceipt {
  merchant: string;
  date: string;
  total: number;
  subtotal?: number;
  tax?: number;
  discount?: number;
  items: GeminiParsedReceiptItem[];
  categoryName: string;
  accountName?: string;
  rawText?: string;
  confidence: number;
}

export interface GeminiParsedBankSms {
  isTransactional: boolean;
  title: string;
  merchant?: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  categoryName: string;
  accountName?: string;
  bankReference?: string;
  date: string;
  currency?: string;
  confidence: number;
}

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-1.5-flash'];

async function callGeminiStructured<T>(
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<T | null> {
  const apiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    return null;
  }

  for (const model of GEMINI_MODELS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        },
      );

      clearTimeout(timeoutId);

      if (!response.ok) {
        continue;
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawJson) continue;

      return JSON.parse(rawJson) as T;
    } catch {
      // Fall back to next model or null
    }
  }

  return null;
}

/**
 * Attempts to parse natural language financial input using Google Gemini.
 * Uses the free Google AI Studio API key (GEMINI_API_KEY).
 * If the key is not configured, or if the request fails (offline, rate limit, timeout),
 * it returns null so the system seamlessly falls back to the smart local algorithm.
 */
export async function parseWithGemini(
  input: string,
  categories: Array<{ id: string; name: string }>,
  accounts: Array<{ id: string; name: string; type: string }>,
  currency = 'LKR',
): Promise<GeminiParsedTransaction | null> {
  const todayStr = new Date().toISOString().split('T')[0];
  const categoryNames = categories.map((c) => c.name);
  const accountNames = accounts.map((a) => a.name);

  const systemPrompt = `You are a financial transaction parser for FinTrack.
Your job is to extract structured transaction details from user messages.
Today is ${todayStr}. User's currency is ${currency}.

Available Categories: ${categoryNames.join(', ')}
Available Accounts: ${accountNames.join(', ')}

Classification Rules:
1. TYPE:
   - "INCOME" if the user received money, got a salary, gift, allowance, mom/dad gave money, client payment, dividend, or deposit.
   - "EXPENSE" if the user paid for, spent, bought, or incurred a cost.
2. TITLE:
   - Extract the clean merchant, person, or reason (e.g., "Keells Super", "Mom", "Dialog Broadband", "Uber Trip"). Avoid redundant filler words like "spent", "paid", "bought".
3. AMOUNT:
   - Numeric number only (e.g. 100, 3000, 12500). Handle "k" notation (e.g. "400k" = 400000).
4. CATEGORY:
   - Pick the single closest matching category name from the Available Categories list. If income from a person/family, pick Allowance/Gifts/Income rather than an expense category.
5. ACCOUNT:
   - Pick the best account name if mentioned (e.g. Cash, Bank, Card), or omit if not specified.
6. DATE:
   - YYYY-MM-DD format. Handle "yesterday", "tomorrow", or specific days.

Return ONLY a valid JSON object matching the requested schema.`;

  const payload = {
    contents: [
      {
        parts: [
          {
            text: `${systemPrompt}\n\nParse this input:\n"${input}"`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          amount: { type: 'NUMBER' },
          type: { type: 'STRING', enum: ['INCOME', 'EXPENSE'] },
          categoryName: { type: 'STRING' },
          accountName: { type: 'STRING' },
          date: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['title', 'amount', 'type', 'categoryName', 'date'],
      },
    },
  };

  const parsed = await callGeminiStructured<GeminiParsedTransaction>(payload, 4000);
  if (parsed && parsed.amount && parsed.amount > 0 && parsed.title) {
    return parsed;
  }

  return null;
}

export async function parseReceiptWithGemini(params: {
  imageBase64?: string;
  mimeType?: string;
  rawText?: string;
  categories: Array<{ id: string; name: string }>;
  accounts: Array<{ id: string; name: string; type: string }>;
  currency?: string;
}): Promise<GeminiParsedReceipt | null> {
  const { imageBase64, mimeType, rawText, categories, accounts, currency = 'LKR' } = params;
  const todayStr = new Date().toISOString().split('T')[0];
  const categoryNames = categories.map((c) => c.name);
  const accountNames = accounts.map((a) => a.name);

  const prompt = `You are a grocery and retail bill receipt parser for FinTrack.
Today is ${todayStr}. User's currency is ${currency}.
Available Categories: ${categoryNames.join(', ')}
Available Accounts: ${accountNames.join(', ')}

Extract structured receipt details from the provided receipt image and/or OCR text:
- merchant: Clean store/shop name (e.g. "Keells Super", "Cargills Food City", "Arpico Supercentre").
- date: YYYY-MM-DD format (use ${todayStr} if unreadable).
- total: Final payable grand total as a positive number.
- subtotal, tax, discount: Optional numbers if shown.
- items: Array of purchased line items with name, quantity (default 1), optional unitPrice, and totalPrice.
- categoryName: Best matching category from Available Categories (e.g. Food, Groceries, Healthcare, Shopping).
- accountName: Best matching account if payment method (Cash/Card/Bank) is shown, else omit.
- rawText: Concise plain-text transcription of the receipt key lines.
- confidence: Number between 0 and 1.

Return ONLY valid JSON matching the schema.`;

  const parts: Array<Record<string, unknown>> = [];
  if (imageBase64 && mimeType) {
    parts.push({
      inlineData: {
        mimeType,
        data: imageBase64,
      },
    });
  }
  parts.push({
    text: rawText ? `${prompt}\n\nReceipt text:\n${rawText}` : prompt,
  });

  const payload = {
    contents: [{ parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          merchant: { type: 'STRING' },
          date: { type: 'STRING' },
          total: { type: 'NUMBER' },
          subtotal: { type: 'NUMBER' },
          tax: { type: 'NUMBER' },
          discount: { type: 'NUMBER' },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                quantity: { type: 'NUMBER' },
                unitPrice: { type: 'NUMBER' },
                totalPrice: { type: 'NUMBER' },
              },
              required: ['name', 'quantity', 'totalPrice'],
            },
          },
          categoryName: { type: 'STRING' },
          accountName: { type: 'STRING' },
          rawText: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['merchant', 'date', 'total', 'items', 'categoryName', 'confidence'],
      },
    },
  };

  const parsed = await callGeminiStructured<GeminiParsedReceipt>(payload, 10000);
  if (parsed && parsed.total > 0 && parsed.merchant) {
    return parsed;
  }

  return null;
}

export async function parseBankSmsWithGemini(params: {
  sender: string;
  rawMessage: string;
  receivedAt?: string;
  categories: Array<{ id: string; name: string }>;
  accounts: Array<{ id: string; name: string; type: string }>;
  currency?: string;
}): Promise<GeminiParsedBankSms | null> {
  const { sender, rawMessage, receivedAt, categories, accounts, currency = 'LKR' } = params;
  const fallbackDate = (receivedAt ? new Date(receivedAt) : new Date()).toISOString().split('T')[0];
  const categoryNames = categories.map((c) => c.name);
  const accountNames = accounts.map((a) => a.name);

  const prompt = `You are a bank & mobile-wallet transaction SMS parser for FinTrack.
Default currency is ${currency}. Message received date is ${fallbackDate}.
Available Categories: ${categoryNames.join(', ')}
Available Accounts: ${accountNames.join(', ')}

Rules:
1. Set isTransactional = false for OTPs, verification codes, marketing/promo offers, loan ads, or pure balance inquiries without a debit/credit event.
2. Set isTransactional = true ONLY for actual completed debits, card spends, ATM withdrawals, transfers, credits, salaries, or refunds.
3. type: "EXPENSE" for debit/spend/POS/ATM/paid/sent; "INCOME" for credit/received/deposit/salary/refund.
4. title: Clean merchant/counterparty or concise description.
5. merchant: Clean merchant/counterparty name if present.
6. bankReference: Reference/auth/trace number if present.
7. categoryName: Closest matching category from Available Categories.
8. accountName: Closest matching account from Available Accounts if identifiable from sender or message.
9. date: YYYY-MM-DD format.

Sender: "${sender}"
Message: "${rawMessage}"

Return ONLY valid JSON matching the schema.`;

  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          isTransactional: { type: 'BOOLEAN' },
          title: { type: 'STRING' },
          merchant: { type: 'STRING' },
          amount: { type: 'NUMBER' },
          type: { type: 'STRING', enum: ['INCOME', 'EXPENSE'] },
          categoryName: { type: 'STRING' },
          accountName: { type: 'STRING' },
          bankReference: { type: 'STRING' },
          date: { type: 'STRING' },
          currency: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['isTransactional', 'title', 'amount', 'type', 'categoryName', 'date', 'confidence'],
      },
    },
  };

  const parsed = await callGeminiStructured<GeminiParsedBankSms>(payload, 4000);
  if (parsed && typeof parsed.isTransactional === 'boolean') {
    if (!parsed.isTransactional || parsed.amount > 0) {
      return parsed;
    }
  }

  return null;
}
