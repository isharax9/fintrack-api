import { z } from 'zod';
import { LoanInterestType, LoanStatus, LoanType } from '@prisma/client';

const dateSchema = z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
  message: 'Invalid date format',
});

export const createLoanSchema = z.object({
  name: z.string().trim().min(1).max(120),
  counterparty: z.string().trim().min(1).max(120),
  type: z.nativeEnum(LoanType).default(LoanType.BORROWED),
  principalAmount: z.number().positive(),
  interestRateAnnual: z.number().min(0).max(200),
  interestType: z.nativeEnum(LoanInterestType).default(LoanInterestType.REDUCING),
  tenureMonths: z.number().int().min(1).max(600),
  startDate: dateSchema,
  nextDueDate: dateSchema.optional(),
  accountId: z.string().cuid().optional(),
  categoryId: z.string().cuid().optional(),
  recordDisbursement: z.boolean().default(false),
  notes: z.string().max(500).optional(),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const updateLoanSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  counterparty: z.string().trim().min(1).max(120).optional(),
  nextDueDate: dateSchema.nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  status: z.nativeEnum(LoanStatus).optional(),
  accountId: z.string().cuid().nullable().optional(),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const recordLoanPaymentSchema = z.object({
  amount: z.number().positive(),
  paymentDate: dateSchema.optional(),
  postTransaction: z.boolean().default(false),
  accountId: z.string().cuid().optional(),
  categoryId: z.string().cuid().optional(),
  notes: z.string().max(500).optional(),
});

export const loanQuerySchema = z.object({
  status: z.nativeEnum(LoanStatus).optional(),
  type: z.nativeEnum(LoanType).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const loanParamsSchema = z.object({
  id: z.string().cuid(),
});

export type CreateLoanInput = z.infer<typeof createLoanSchema>;
export type UpdateLoanInput = z.infer<typeof updateLoanSchema>;
export type RecordLoanPaymentInput = z.infer<typeof recordLoanPaymentSchema>;
export type LoanQuery = z.infer<typeof loanQuerySchema>;
