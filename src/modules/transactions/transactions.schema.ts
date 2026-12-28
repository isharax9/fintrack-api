import { z } from 'zod';
import { TransactionType } from '@prisma/client';

const dateSchema = z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
  message: 'Invalid date format',
});

export const createTransactionSchema = z.object({
  title: z.string().min(1),
  amount: z.number().positive(),
  type: z.nativeEnum(TransactionType),
  categoryId: z.string().cuid(),
  date: dateSchema,
  notes: z.string().optional(),
  accountId: z.string().cuid().optional(),
  tagIds: z.array(z.string().cuid()).optional(),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const updateTransactionSchema = createTransactionSchema.partial().extend({
  accountId: z.string().cuid().nullable().optional(),
});

export const transactionQuerySchema = z.object({
  search: z.string().trim().min(1).max(120).optional(),
  type: z.nativeEnum(TransactionType).optional(),
  categoryId: z.string().cuid().optional(),
  accountId: z.string().cuid().optional(),
  tagId: z.string().cuid().optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(100).default(10),
});

export const transactionParamsSchema = z.object({
  id: z.string().cuid(),
});

export const smartParseSchema = z.object({
  text: z.string().min(1).max(300),
});

export const aiCommandSchema = z.object({
  command: z.string().min(1).max(300),
});

export const scanBillJsonSchema = z
  .object({
    imageBase64: z.string().min(1).optional(),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
    rawText: z.string().trim().min(1).max(15000).optional(),
    accountId: z.string().cuid().optional(),
  })
  .refine((val) => Boolean(val.imageBase64 || val.rawText), {
    message: 'Either imageBase64 or rawText is required',
  })
  .refine((val) => !val.imageBase64 || Boolean(val.mimeType), {
    message: 'mimeType is required when imageBase64 is provided',
  });

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;
export type TransactionParams = z.infer<typeof transactionParamsSchema>;
export type SmartParseInput = z.infer<typeof smartParseSchema>;
export type AiCommandInput = z.infer<typeof aiCommandSchema>;
export type ScanBillJsonInput = z.infer<typeof scanBillJsonSchema>;
