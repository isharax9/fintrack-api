import { z } from 'zod';
import { TransactionType } from '@prisma/client';

const dateSchema = z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
  message: 'Invalid date format',
});

export const ingestSmsSchema = z.object({
  sender: z.string().trim().min(1).max(80),
  rawMessage: z.string().trim().min(1).max(2000),
  receivedAt: dateSchema.optional(),
  deviceMessageId: z.string().trim().max(120).optional(),
  accountId: z.string().cuid().optional(),
  autoPost: z.boolean().optional().default(false),
});

export const ingestSmsBatchSchema = z.object({
  items: z.array(ingestSmsSchema).min(1).max(25),
  autoPost: z.boolean().optional(),
});

export const smsAuditQuerySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'EDITED', 'REJECTED', 'ALL']).default('PENDING'),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const updateSmsAuditSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  amount: z.number().positive().optional(),
  type: z.nativeEnum(TransactionType).optional(),
  categoryId: z.string().cuid().nullable().optional(),
  accountId: z.string().cuid().nullable().optional(),
  transactionDate: dateSchema.optional(),
  notes: z.string().max(500).nullable().optional(),
  merchant: z.string().max(120).nullable().optional(),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const approveSmsAuditSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  amount: z.number().positive().optional(),
  type: z.nativeEnum(TransactionType).optional(),
  categoryId: z.string().cuid().optional(),
  accountId: z.string().cuid().nullable().optional(),
  transactionDate: dateSchema.optional(),
  notes: z.string().max(500).nullable().optional(),
  tagIds: z.array(z.string().cuid()).optional(),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const rejectSmsAuditSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const smsAuditParamsSchema = z.object({
  id: z.string().cuid(),
});

export type IngestSmsInput = z.infer<typeof ingestSmsSchema>;
export type IngestSmsBatchInput = z.infer<typeof ingestSmsBatchSchema>;
export type SmsAuditQuery = z.infer<typeof smsAuditQuerySchema>;
export type UpdateSmsAuditInput = z.infer<typeof updateSmsAuditSchema>;
export type ApproveSmsAuditInput = z.infer<typeof approveSmsAuditSchema>;
export type RejectSmsAuditInput = z.infer<typeof rejectSmsAuditSchema>;
