import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../middleware/authenticate';
import { errorHandler } from '../../utils/errors';

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  prisma: {
    category: { findMany: vi.fn() },
    account: { findMany: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
  },
  createAuditLog: vi.fn(),
  parseWithGemini: vi.fn(),
  parseReceiptWithGemini: vi.fn(),
  parseBankSmsWithGemini: vi.fn(),
}));

vi.mock('../../utils/jwt', () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));
vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));
vi.mock('../audit/audit.service', () => ({ createAuditLog: mocks.createAuditLog }));
vi.mock('../../services/ai.service', () => ({
  parseWithGemini: mocks.parseWithGemini,
  parseReceiptWithGemini: mocks.parseReceiptWithGemini,
  parseBankSmsWithGemini: mocks.parseBankSmsWithGemini,
}));

const sampleCategories = [
  { id: 'cat_food', name: 'Food', color: '#f59e0b', icon: 'utensils' },
  { id: 'cat_health', name: 'Healthcare', color: '#ef4444', icon: 'heart' },
  { id: 'cat_util', name: 'Utilities', color: '#3b82f6', icon: 'zap' },
  { id: 'cat_income', name: 'Salary', color: '#10b981', icon: 'wallet' },
];

const sampleAccounts = [
  { id: 'acc_combank', name: 'Commercial Bank', type: 'BANK' },
  { id: 'acc_cash', name: 'Cash Wallet', type: 'CASH' },
];

describe('bill scanning & bank SMS parsing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockReturnValue({ userId: 'user_1', sessionId: 'session_1' });
    mocks.prisma.category.findMany.mockResolvedValue(sampleCategories);
    mocks.prisma.account.findMany.mockResolvedValue(sampleAccounts);
    mocks.prisma.user.findUnique.mockResolvedValue({ currency: 'LKR' });
    mocks.parseWithGemini.mockResolvedValue(null);
    mocks.parseReceiptWithGemini.mockResolvedValue(null);
    mocks.parseBankSmsWithGemini.mockResolvedValue(null);
  });

  describe('parseReceiptTextOffline', () => {
    it('extracts merchant, date, items, subtotal, tax, discount, grand total and formats notes', async () => {
      const { parseReceiptTextOffline } = await import('./transactions.service');
      const rawReceipt = [
        'KEELLS SUPER - COLOMBO 03',
        'Date: 2026-10-12',
        'Fresh Milk 1L    450.00',
        'Brown Bread x2   320.00',
        'SUBTOTAL         770.00',
        'TAX               38.50',
        'DISCOUNT          20.00',
        'GRAND TOTAL      788.50',
        'PAID BY CARD',
      ].join('\n');

      const parsed = parseReceiptTextOffline(rawReceipt, sampleCategories, sampleAccounts, 'LKR');

      expect(parsed.merchant).toBe('Keells Super');
      expect(parsed.date).toBe('2026-10-12');
      expect(parsed.amount).toBe(788.5);
      expect(parsed.subtotal).toBe(770);
      expect(parsed.tax).toBe(38.5);
      expect(parsed.discount).toBe(20);
      expect(parsed.items).toHaveLength(2);
      expect(parsed.categoryId).toBe('cat_food');
      expect(parsed.notes).toContain('Items:');
      expect(parsed.notes).toContain('Fresh Milk 1L x1 (450.00)');
      expect(parsed.notes).toContain('Subtotal: 770.00');
      expect(parsed.notes).toContain('Tax: 38.50');
      expect(parsed.notes).toContain('Discount: 20.00');
      expect(parsed.source).toBe('algorithm');
    });

    it('falls back to summing items[].totalPrice when no explicit TOTAL line is matched', async () => {
      const { parseReceiptTextOffline } = await import('./transactions.service');
      const rawReceipt = [
        'CARGILLS FOOD CITY',
        '12/10/2026',
        'Anchor Milk 400g    1050.00',
        'Eggs 10 pack         450.00',
      ].join('\n');

      const parsed = parseReceiptTextOffline(rawReceipt, sampleCategories, sampleAccounts, 'LKR');

      expect(parsed.merchant).toBe('Cargills Food City');
      expect(parsed.items).toHaveLength(2);
      expect(parsed.amount).toBe(1500);
    });
  });

  describe('validateImageMagicBytes & parseBillReceipt', () => {
    it('validates JPEG, PNG, WebP magic bytes and rejects spoofing', async () => {
      const { validateImageMagicBytes } = await import('./transactions.service');

      const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
      const validWebp = Buffer.from('RIFF1234WEBPxxxx', 'ascii');
      const fakePng = Buffer.from('not-a-png-file', 'ascii');

      expect(validateImageMagicBytes(validPng, 'image/png')).toBe(true);
      expect(validateImageMagicBytes(validJpg, 'image/jpeg')).toBe(true);
      expect(validateImageMagicBytes(validWebp, 'image/webp')).toBe(true);
      expect(validateImageMagicBytes(fakePng, 'image/png')).toBe(false);
      expect(validateImageMagicBytes(validJpg, 'image/png')).toBe(false);
    });

    it('calls Gemini multimodal when image is uploaded and resolves category/account', async () => {
      const { parseBillReceipt } = await import('./transactions.service');
      const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

      mocks.parseReceiptWithGemini.mockResolvedValue({
        merchant: 'Keells Super',
        date: '2026-10-15',
        total: 1250,
        subtotal: 1250,
        items: [{ name: 'Rice 5kg', quantity: 1, unitPrice: 1250, totalPrice: 1250 }],
        categoryName: 'Food',
        accountName: 'Commercial Bank',
        confidence: 0.96,
      });

      const res = await parseBillReceipt('user_1', {
        imageBuffer: validPng,
        mimeType: 'image/png',
      });

      expect(mocks.parseReceiptWithGemini).toHaveBeenCalledTimes(1);
      expect(res.source).toBe('gemini');
      expect(res.amount).toBe(1250);
      expect(res.categoryId).toBe('cat_food');
      expect(res.accountId).toBe('acc_combank');
      expect(res.notes).toContain('Rice 5kg x1 (1250.00)');
    });

    it('POST /api/transactions/scan-bill rejects mismatched magic bytes with 400 and accepts multipart PNG', async () => {
      const transactionsRoutes = (await import('./transactions.routes')).default;
      const app = Fastify({ logger: false });
      app.setErrorHandler(errorHandler);
      app.decorate('authenticate', authenticate);
      await app.register(multipart, { limits: { files: 1, fileSize: 10 * 1024 * 1024 } });
      await app.register(transactionsRoutes, { prefix: '/api/transactions' });
      await app.ready();

      // 1. JSON with invalid base64 magic bytes -> 400
      const badRes = await app.inject({
        method: 'POST',
        url: '/api/transactions/scan-bill',
        headers: { authorization: 'Bearer token' },
        payload: {
          imageBase64: Buffer.from('NOT_A_JPEG').toString('base64'),
          mimeType: 'image/jpeg',
        },
      });
      expect(badRes.statusCode).toBe(400);

      // 2. Multipart PNG upload with mocked Gemini -> 200
      mocks.parseReceiptWithGemini.mockResolvedValue({
        merchant: 'Arpico Supercentre',
        date: '2026-10-15',
        total: 890,
        items: [{ name: 'Tea 200g', quantity: 1, totalPrice: 890 }],
        categoryName: 'Food',
        confidence: 0.93,
      });

      const boundary = '----fintracktestboundary';
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const multipartBody = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="receipt.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        pngHeader,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const okRes = await app.inject({
        method: 'POST',
        url: '/api/transactions/scan-bill',
        headers: {
          authorization: 'Bearer token',
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: multipartBody,
      });

      expect(okRes.statusCode).toBe(200);
      expect(okRes.json()).toMatchObject({
        merchant: 'Arpico Supercentre',
        amount: 890,
        source: 'gemini',
      });

      // 3. Multipart spoofed image/jpeg with non-JPEG bytes -> 400
      const spoofedBody = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="spoof.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        Buffer.from('<html>fake-jpeg-payload</html>'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const spoofRes = await app.inject({
        method: 'POST',
        url: '/api/transactions/scan-bill',
        headers: {
          authorization: 'Bearer token',
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: spoofedBody,
      });
      expect(spoofRes.statusCode).toBe(400);

      // 4. Multipart > 10 MB upload -> 413 PAYLOAD_TOO_LARGE (not 500)
      const oversizedPayload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="huge.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        pngHeader,
        Buffer.alloc(10 * 1024 * 1024 + 1024, 0x41),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const largeRes = await app.inject({
        method: 'POST',
        url: '/api/transactions/scan-bill',
        headers: {
          authorization: 'Bearer token',
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: oversizedPayload,
      });
      expect(largeRes.statusCode).toBe(413);
      expect(largeRes.json()).toMatchObject({
        error: { code: 'PAYLOAD_TOO_LARGE' },
      });

      await app.close();
    });

    it('falls back to offline receipt parser when Gemini returns null (timeout/error)', async () => {
      const { parseBillReceipt } = await import('./transactions.service');
      mocks.parseReceiptWithGemini.mockResolvedValue(null);

      const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const imgRes = await parseBillReceipt('user_1', {
        imageBuffer: validPng,
        mimeType: 'image/png',
        rawText: [
          'CORNER SHOP',
          'Milk 1L    450.00',
          'Bread x2   320.00',
        ].join('\n'),
      });
      expect(mocks.parseReceiptWithGemini).toHaveBeenCalledTimes(1);
      expect(imgRes.source).toBe('algorithm');
      expect(imgRes.amount).toBe(770);
      expect(imgRes.items).toHaveLength(2);
    });
  });

  describe('bank SMS filtering & parsing', () => {
    it('rejects OTP, marketing promos, and pure balance inquiries', async () => {
      const { isTransactionalSms } = await import('./transactions.service');

      expect(
        isTransactionalSms('COMBANK', 'Your OTP is 492810 for LKR 5,000 at Daraz. Do not share.'),
      ).toMatchObject({ isTransactional: false });

      expect(
        isTransactionalSms('COMBANK', 'Your OTP for LKR 5,000 transaction is 123456'),
      ).toMatchObject({ isTransactional: false });

      expect(
        isTransactionalSms('SAMPATH', 'Enjoy 25% discount offer at Keells with your Sampath Card!'),
      ).toMatchObject({ isTransactional: false });

      expect(
        isTransactionalSms('HNB', 'Your A/C XX8901 Available Balance is LKR 120,000.00.'),
      ).toMatchObject({ isTransactional: false });
    });

    it('parses Sri Lankan bank debit & credit SMS offline accurately', async () => {
      const { parseBankSmsOffline } = await import('./transactions.service');

      const debit = parseBankSmsOffline(
        'COMBANK',
        'COMBANK: Purchase of LKR 4,850.00 at KEELLS SUPER on 12/10/2026 using Card ****1234. Avl Bal: LKR 45,150.00. Ref: 981234',
        new Date('2026-10-12T10:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );

      expect(debit.type).toBe('EXPENSE');
      expect(debit.amount).toBe(4850);
      expect(debit.merchant).toContain('KEELLS SUPER');
      expect(debit.bankReference).toBe('981234');
      expect(debit.categoryId).toBe('cat_food');
      expect(debit.accountId).toBe('acc_combank');
      expect(debit.confidence).toBeGreaterThanOrEqual(0.85);

      const rsCompactDebit = parseBankSmsOffline(
        'COMBANK',
        'COMBANK: Your A/C XX8901 debited Rs.4,850.00 at KEELLS SUPER. Avl Bal Rs.45,150.00',
        new Date('2026-10-12T10:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );
      expect(rsCompactDebit.type).toBe('EXPENSE');
      expect(rsCompactDebit.amount).toBe(4850);

      const credit = parseBankSmsOffline(
        'HNB',
        'HNB Alert: Your A/C XX8901 is credited with LKR 125,000.00 on 25/10/2026 from ACME SALARY. Avl Bal: LKR 180,000.00',
        new Date('2026-10-25T09:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );

      expect(credit.type).toBe('INCOME');
      expect(credit.amount).toBe(125000);
      expect(credit.categoryId).toBe('cat_income');

      const creditNoDecimal = parseBankSmsOffline(
        'SAMPATH',
        'Sampath: A/C XX1234 credited LKR 12,500 from ACME',
        new Date('2026-10-25T09:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );
      expect(creditNoDecimal.type).toBe('INCOME');
      expect(creditNoDecimal.amount).toBe(12500);

      const usdCardCharge = parseBankSmsOffline(
        'VISA',
        'Your Visa card was charged $24.99 at AMAZON.COM',
        new Date('2026-10-25T09:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );
      expect(usdCardCharge.type).toBe('EXPENSE');
      expect(usdCardCharge.amount).toBe(24.99);
      expect(usdCardCharge.currency).toBe('USD');
      expect(usdCardCharge.merchant).toBe('AMAZON.COM');
    });

    it('escalates low-confidence SMS to Gemini and respects non-transactional AI result', async () => {
      const { parseBankSms } = await import('./transactions.service');

      mocks.parseBankSmsWithGemini.mockResolvedValue({
        isTransactional: true,
        title: 'Dialog Fiber',
        merchant: 'Dialog',
        amount: 3490,
        type: 'EXPENSE',
        categoryName: 'Utilities',
        accountName: 'Commercial Bank',
        date: '2026-10-12',
        confidence: 0.91,
      });

      const res = await parseBankSms('user_1', {
        sender: 'DIALOG',
        rawMessage: 'Paid Rs 3490 for fiber renewal',
        receivedAt: new Date('2026-10-12T10:00:00Z'),
      });

      expect(res.isTransactional).toBe(true);
      if (res.isTransactional) {
        expect(res.parseSource).toBe('GEMINI');
        expect(res.amount).toBe(3490);
        expect(res.categoryId).toBe('cat_util');
      }
    });

    it('recognizes Sri Lankan known bank senders and blocks OTP/promo senders', async () => {
      const { isKnownFinancialSender, isTransactionalSms, parseBankSmsOffline } = await import(
        './transactions.service'
      );

      expect(isKnownFinancialSender('BOC')).toBe(true);
      expect(isKnownFinancialSender('BOCONLINE')).toBe(true);
      expect(isKnownFinancialSender('SAMPATHTXN')).toBe(true);
      expect(isKnownFinancialSender('DFCC Bank')).toBe(true);
      expect(isKnownFinancialSender('SoftlogicFD')).toBe(true);
      expect(isKnownFinancialSender('KOKO')).toBe(true);
      expect(isKnownFinancialSender('sampathotp')).toBe(false);
      expect(isKnownFinancialSender('DialogPROMO')).toBe(false);

      expect(
        isTransactionalSms('sampathotp', 'Your code is 482910 for Rs. 5,000 payment').isTransactional,
      ).toBe(false);
      expect(
        isTransactionalSms('DialogPROMO', 'Get 50% off on Rs. 1,000 data pack!').isTransactional,
      ).toBe(false);

      const bocSalary = parseBankSmsOffline(
        'BOC',
        'BOC Alert: Your A/C XX4411 credited with LKR 185,000.00 Salary from HELASOFT on 2026-12-18.',
        new Date('2026-12-18T08:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );
      expect(bocSalary.isKnownSender).toBe(true);
      expect(bocSalary.type).toBe('INCOME');
      expect(bocSalary.amount).toBe(185000);
      expect(bocSalary.confidence).toBeGreaterThanOrEqual(0.85);

      const subAutoDebit = parseBankSmsOffline(
        'SAMPATHTXN',
        'Sampath Card ending 9912 auto-debit LKR 2,499.00 for Netflix Subscription renewed.',
        new Date('2026-12-18T09:00:00Z'),
        sampleCategories,
        sampleAccounts,
      );
      expect(subAutoDebit.isKnownSender).toBe(true);
      expect(subAutoDebit.type).toBe('EXPENSE');
      expect(subAutoDebit.amount).toBe(2499);
    });
  });
});
