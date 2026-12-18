import { TransactionStatus, TransactionType } from '@constants/enums';
import { ZodValidationPipe } from '@shared/pipes/ZodValidation';
import { z } from 'zod';

const itemSchema = z
  .object({
    accountId: z.string().uuid(),
    externalId: z.string().trim().min(1).max(128).nullish(),
    destinationAccountId: z.string().uuid().nullish(),
    categoryId: z.string().uuid().nullish(),
    title: z.string().trim().min(1).max(200),
    description: z.string().nullish(),
    amount: z.coerce.bigint().positive().max(9_999_999_999n),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    type: z.nativeEnum(TransactionType),
    status: z.nativeEnum(TransactionStatus).optional(),
  })
  .refine(
    (item) =>
      item.type !== TransactionType.TRANSFER || !!item.destinationAccountId,
  );
const schema = z.object({
  items: z.array(itemSchema).min(1).max(200),
  skipBalanceUpdate: z.boolean().default(false),
});
export type CreateTransactionsBatchRequest = z.infer<typeof schema>;
export const CreateTransactionsBatchPipe = new ZodValidationPipe(schema);
