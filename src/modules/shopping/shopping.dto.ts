import { MAX_REPORT_YEAR, MIN_REPORT_YEAR } from '@constants/reportYear';
import { ZodValidationPipe } from '@shared/pipes/ZodValidation';
import { z } from 'zod';
import { SHOPPING_UNITS, hasSafeItemsSum, normalizeName } from './shopping';

const monthKey = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .refine((value) => {
    const year = Number(value.slice(0, 4));
    return year >= MIN_REPORT_YEAR && year <= MAX_REPORT_YEAR;
  });

const id = z.string().uuid();
const limit = z.coerce.number().int().min(1).max(100);
const cents = z.number().int().safe().nonnegative();
const name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !value.includes('\0'));
const purchasedAt = z.union([
  z.string().date(),
  z
    .string()
    .datetime({ offset: true })
    .refine((value) => Number.isFinite(Date.parse(value))),
]);

const lineSchema = z
  .object({
    productId: id.nullish(),
    name: name.refine((value) => normalizeName(value).length > 0),
    categoryId: id.nullish(),
    quantityMilli: z.number().int().safe().positive(),
    unit: z.enum(SHOPPING_UNITS),
    unitPriceCents: cents.nullish(),
    lineTotalCents: cents.nullish(),
  })
  .strict();

export type ShoppingLine = z.infer<typeof lineSchema>;

export const checkoutSchema = z
  .object({
    clientCheckoutId: name,
    monthKey,
    accountId: id,
    purchasedAt,
    totalPaidCents: cents.positive(),
    existingTransactionId: id.nullish(),
    items: z.array(lineSchema).min(1).max(500),
  })
  .strict()
  .refine(({ items }) => hasSafeItemsSum(items), {
    message: 'Total dos itens inválido.',
    path: ['items'],
  });

export const monthSchema = z.object({ monthKey }).strict();
export const dismissSchema = monthSchema.extend({ productId: id });
export const productsSchema = z
  .object({
    q: z
      .string()
      .trim()
      .max(200)
      .refine((value) => !value.includes('\0'))
      .default(''),
    limit: limit.default(20),
  })
  .strict();
export const historySchema = z.object({ limit: limit.default(12) }).strict();
export const idSchema = id;

export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type ProductsQuery = z.infer<typeof productsSchema>;
export type MonthQuery = z.infer<typeof monthSchema>;
export type DismissInput = z.infer<typeof dismissSchema>;
export type HistoryQuery = z.infer<typeof historySchema>;

export const CheckoutPipe = new ZodValidationPipe(checkoutSchema);
export const MonthQueryPipe = new ZodValidationPipe(monthSchema);
export const DismissPipe = new ZodValidationPipe(dismissSchema);
export const ProductsQueryPipe = new ZodValidationPipe(productsSchema);
export const HistoryQueryPipe = new ZodValidationPipe(historySchema);
export const IdParamPipe = new ZodValidationPipe(idSchema);
