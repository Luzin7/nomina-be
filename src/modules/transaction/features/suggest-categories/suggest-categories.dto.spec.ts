import { SuggestCategoriesPipe } from './suggest-categories.dto';

describe('SuggestCategoriesPipe', () => {
  it('accepts valid input', () => {
    expect(
      SuggestCategoriesPipe.transform({
        items: [{ title: ' café ', type: 'EXPENSE' }],
      }),
    ).toEqual({ items: [{ title: 'café', type: 'EXPENSE' }] });
  });
  it.each([
    { items: [] },
    { items: Array(201).fill({ title: 'x', type: 'EXPENSE' }) },
    { items: [{ title: '', type: 'EXPENSE' }] },
    { items: [{ title: 'x', type: 'OTHER' }] },
  ])('rejects invalid input', (input) => {
    expect(() => SuggestCategoriesPipe.transform(input)).toThrow();
  });
});
