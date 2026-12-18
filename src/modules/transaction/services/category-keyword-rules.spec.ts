import { suggestCategoryNameByKeyword } from './category-keyword-rules';

describe('suggestCategoryNameByKeyword', () => {
  it.each([
    ['IFOOD *RESTAURANTE', 'Delivery'],
    ['UBER *TRIP', 'App/Corrida'],
    ['Padaria Central', 'Café/Padaria'],
    ['FARMÁCIA Central', 'Farmácia'],
  ])('resolves %s', (title, expected) =>
    expect(suggestCategoryNameByKeyword(title, 'EXPENSE')).toBe(expected),
  );
  it('does not suggest an expense category for income', () =>
    expect(suggestCategoryNameByKeyword('IFOOD', 'INCOME')).toBeNull());
  it('returns null for an unknown merchant', () =>
    expect(suggestCategoryNameByKeyword('XYZ', 'EXPENSE')).toBeNull());
  it.each(['CDB', 'Resgate', 'Aplicação', 'RDB', 'Tesouro', 'Rendimento'])(
    'recognizes investment %s in both types',
    (title) => {
      expect(suggestCategoryNameByKeyword(title, 'EXPENSE')).toBe(
        'Investimentos',
      );
      expect(suggestCategoryNameByKeyword(title, 'INCOME')).toBe(
        'Investimentos',
      );
    },
  );
});
