import { z } from 'zod';

export const createAccountSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['BANK', 'CASH', 'CREDIT', 'WALLET']),
  balance: z.number().optional().default(0),
  brandKey: z.string().trim().max(64).nullable().optional(),
});

export const updateAccountSchema = createAccountSchema.partial().extend({
  balance: z.number().optional(),
});

export const accountParamsSchema = z.object({
  id: z.string().cuid(),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
export type AccountParams = z.infer<typeof accountParamsSchema>;
