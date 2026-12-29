import { z } from 'zod';

export const bootstrapSyncQuerySchema = z.object({
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  transactionLimit: z.coerce.number().int().min(1).max(200).default(100),
});

export type BootstrapSyncQuery = z.infer<typeof bootstrapSyncQuerySchema>;
