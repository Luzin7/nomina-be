import { merchantLookupKeys } from './merchant-lookup';

const row = (overrides: Record<string, unknown> = {}) => ({
  description: 'Compra no débito - Mercado Livre',
  amountCents: -100,
  alerts: [],
  match: { classification: 'new' },
  ...overrides,
});

describe('merchant lookup keys', () => {
  it('groups matching merchants separately by direction', () => {
    expect(
      merchantLookupKeys([row(), row(), row({ amountCents: 100 })]),
    ).toEqual([
      { merchantKey: 'MERCADO LIVRE', type: 'EXPENSE' },
      { merchantKey: 'MERCADO LIVRE', type: 'INCOME' },
    ]);
  });

  it('does not suggest categories for transfers, ambiguous matches or empty merchants', () => {
    expect(
      merchantLookupKeys([
        row({ alerts: ['possible_investment_movement'] }),
        row({ match: { classification: 'ambiguous' } }),
        row({ description: 'PIX 12345678900' }),
        row({ amountCents: 0 }),
      ]),
    ).toEqual([]);
  });
});
