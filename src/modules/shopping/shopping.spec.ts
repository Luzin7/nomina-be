import { randomUUID } from 'node:crypto';
import {
  checkoutSchema,
  monthSchema,
  productsSchema,
  historySchema,
} from './shopping.dto';
import {
  normalizeName,
  payloadHash,
  lineTotal,
  previousMonths,
} from './shopping';

const item = {
  name: '  Café  ',
  quantityMilli: 1250,
  unit: 'kg',
  unitPriceCents: 102,
};
const checkout = {
  accountId: randomUUID(),
  clientCheckoutId: 'test-1',
  monthKey: '2026-01',
  purchasedAt: '2026-01-31T21:00:00-03:00',
  totalPaidCents: 130,
  items: [item],
};

describe('shopping input', () => {
  it('normalizes accents, case and whitespace', () => {
    expect(normalizeName('  AÇÚCAR \t Cristal  ')).toBe('acucar cristal');
  });
  it('hashes parsed content independently of key order and equivalent timestamp offsets', () => {
    const parsed = checkoutSchema.parse(checkout);
    const reordered = {
      ...parsed,
      items: [
        {
          unit: 'kg' as const,
          name: 'Café',
          unitPriceCents: 102,
          quantityMilli: 1250,
        },
      ],
    };
    const utcEquivalent = {
      ...parsed,
      purchasedAt: '2026-02-01T00:00:00.000Z',
    };
    expect(payloadHash(reordered)).toBe(payloadHash(parsed));
    expect(payloadHash(utcEquivalent)).toBe(payloadHash(parsed));
    expect(payloadHash({ ...parsed, totalPaidCents: 131 })).not.toBe(
      payloadHash(parsed),
    );
    expect(
      payloadHash({
        ...parsed,
        items: [{ ...parsed.items[0], name: 'Leite' }],
      }),
    ).not.toBe(payloadHash(parsed));
  });
  it('rounds fractional units once and preserves explicit and unknown totals', () => {
    const [line] = checkoutSchema.parse(checkout).items;
    expect(lineTotal(line)).toBe(128);
    expect(lineTotal({ ...line, lineTotalCents: 0 })).toBe(0);
    expect(lineTotal({ ...line, unitPriceCents: null })).toBeNull();
  });
  it.each([
    { workspaceId: randomUUID() },
    { items: [] },
    { totalPaidCents: 0 },
    { totalPaidCents: 0.5 },
    { purchasedAt: '2026-02-30' },
    { purchasedAt: '2026-01-01T10:00:00' },
    { monthKey: '2026-13' },
  ])('rejects invalid checkout %j', (override) => {
    expect(checkoutSchema.safeParse({ ...checkout, ...override }).success).toBe(
      false,
    );
  });
  it.each([
    { unit: 'ml' },
    { quantityMilli: 0 },
    { name: ' ' },
    { quantityMilli: 1.2 },
    { lineTotalCents: -1 },
    { unitPriceCents: Number.MAX_SAFE_INTEGER },
  ])('rejects invalid line %j', (override) => {
    expect(
      checkoutSchema.safeParse({
        ...checkout,
        items: [{ ...item, ...override }],
      }).success,
    ).toBe(false);
  });
  it('bounds queries and computes a cross-year window', () => {
    expect(previousMonths('2026-02')).toEqual([
      '2026-01',
      '2025-12',
      '2025-11',
    ]);
    expect(monthSchema.safeParse({ monthKey: '2026-00' }).success).toBe(false);
    expect(productsSchema.parse({}).limit).toBe(20);
    expect(historySchema.parse({}).limit).toBe(12);
    expect(productsSchema.safeParse({ limit: '99999' }).success).toBe(false);
  });
});
