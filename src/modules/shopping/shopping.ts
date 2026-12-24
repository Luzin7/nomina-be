import { createHash } from 'node:crypto';
import type { CheckoutInput, ShoppingLine } from './shopping.dto';

export const SHOPPING_UNITS = [
  'un',
  'kg',
  'g',
  'L',
  'mL',
  'pct',
  'cx',
  'dz',
] as const;

export type ShoppingUnit = (typeof SHOPPING_UNITS)[number];

export const SUPERMERCADO_CATEGORY_NAME = 'Supermercado';
export const SHOPPING_TRANSACTION_TITLE = 'Compra de mercado';

export const normalizeName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/gu, ' ');

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const normalizePurchasedAtForHash = (value: string): string => {
  if (DATE_ONLY_PATTERN.test(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
};

export function payloadHash(input: CheckoutInput): string {
  const content = [
    input.monthKey,
    input.accountId,
    normalizePurchasedAtForHash(input.purchasedAt),
    input.totalPaidCents,
    input.existingTransactionId ?? null,
    input.items.map((item) => [
      item.productId ?? null,
      item.name,
      item.categoryId ?? null,
      item.quantityMilli,
      item.unit,
      item.unitPriceCents ?? null,
      item.lineTotalCents ?? null,
    ]),
  ];

  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function lineTotal(item: ShoppingLine): number | null {
  if (item.lineTotalCents != null) return item.lineTotalCents;
  if (item.unitPriceCents == null) return null;

  return Number(
    (BigInt(item.quantityMilli) * BigInt(item.unitPriceCents) + 500n) / 1000n,
  );
}

export function sumLineTotals(items: ShoppingLine[]): number {
  return items.reduce((sum, item) => sum + (lineTotal(item) ?? 0), 0);
}

export function hasSafeItemsSum(items: ShoppingLine[]): boolean {
  let total = 0n;

  for (const item of items) {
    if (!Number.isSafeInteger(item.quantityMilli) || item.quantityMilli <= 0) {
      return false;
    }
    if (
      item.unitPriceCents != null &&
      (!Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0)
    ) {
      return false;
    }
    if (
      item.lineTotalCents != null &&
      (!Number.isSafeInteger(item.lineTotalCents) || item.lineTotalCents < 0)
    ) {
      return false;
    }

    const line = lineTotal(item);
    if (line !== null) {
      if (!Number.isSafeInteger(line) || line < 0) return false;
      total += BigInt(line);
    }
  }

  return total <= BigInt(Number.MAX_SAFE_INTEGER);
}

export function previousMonths(monthKey: string): string[] {
  const [year, month] = monthKey.split('-').map(Number);

  return [1, 2, 3].map((offset) =>
    new Date(Date.UTC(year, month - 1 - offset, 1)).toISOString().slice(0, 7),
  );
}
