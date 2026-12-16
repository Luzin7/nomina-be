import { ZodValidationPipe } from '@shared/pipes/ZodValidation';
import { z } from 'zod';

const schema = z.object({
  items: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        type: z.enum(['EXPENSE', 'INCOME', 'TRANSFER']),
      }),
    )
    .min(1)
    .max(200),
});
export type SuggestCategoriesRequest = z.infer<typeof schema>;
export const SuggestCategoriesPipe = new ZodValidationPipe(schema);
