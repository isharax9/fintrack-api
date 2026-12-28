import { z } from 'zod';
import { FdCompoundingFrequency, FdStatus } from '@prisma/client';

const dateSchema = z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
  message: 'Invalid date format',
});

export const createFixedDepositSchema = z.object({
  institution: z.string().trim().min(1).max(120),
  certificateNumber: z.string().trim().max(80).optional(),
  principalAmount: z.number().positive(),
  interestRateAnnual: z.number().min(0).max(100),
  compoundingFrequency: z.nativeEnum(FdCompoundingFrequency).default(FdCompoundingFrequency.QUARTERLY),
  tenureMonths: z.number().int().min(1).max(600),
  startDate: dateSchema,
  accountId: z.string().cuid().optional(),
  categoryId: z.string().cuid().optional(),
  deductFromAccount: z.boolean().default(false),
  penaltyRate: z.number().min(0).max(50).optional(),
  autoRenew: z.boolean().default(false),
  notes: z.string().max(500).optional(),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const updateFixedDepositSchema = z
  .object({
    institution: z.string().trim().min(1).max(120).optional(),
    certificateNumber: z.string().trim().max(80).nullable().optional(),
    interestRateAnnual: z.number().min(0).max(100).optional(),
    compoundingFrequency: z.nativeEnum(FdCompoundingFrequency).optional(),
    tenureMonths: z.number().int().min(1).max(600).optional(),
    startDate: dateSchema.optional(),
    penaltyRate: z.number().min(0).max(50).nullable().optional(),
    autoRenew: z.boolean().optional(),
    notes: z.string().max(500).nullable().optional(),
    brandKey: z.string().trim().max(64).nullable().optional(),
    principalAmount: z
      .undefined({ error: 'principalAmount is immutable and cannot be updated' })
      .optional(),
    accountId: z
      .undefined({ error: 'accountId is immutable and cannot be updated' })
      .optional(),
  });

export const withdrawFixedDepositSchema = z.object({
  withdrawalDate: dateSchema.optional(),
  actualPayoutAmount: z.number().positive().optional(),
  creditAccount: z.boolean().default(false),
  accountId: z.string().cuid().optional(),
  categoryId: z.string().cuid().optional(),
  notes: z.string().max(500).optional(),
});

export const fixedDepositQuerySchema = z.object({
  status: z.nativeEnum(FdStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const fixedDepositParamsSchema = z.object({
  id: z.string().cuid(),
});

export type CreateFixedDepositInput = z.infer<typeof createFixedDepositSchema>;
export type UpdateFixedDepositInput = Omit<
  z.infer<typeof updateFixedDepositSchema>,
  'principalAmount' | 'accountId'
>;
export type WithdrawFixedDepositInput = z.infer<typeof withdrawFixedDepositSchema>;
export type FixedDepositQuery = z.infer<typeof fixedDepositQuerySchema>;
