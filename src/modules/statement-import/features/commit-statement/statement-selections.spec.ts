import { buildStatementDecisions } from './statement-selections';

const rows = [
  { nativeId: 'bank-1' },
  { nativeId: 'bank-2' },
  { nativeId: 'bank-3' },
];

describe('statement selections', () => {
  it('maps compact row numbers to explicit import and skip decisions', () => {
    expect(
      buildStatementDecisions(rows, {
        groups: [
          { rows: [1, 3], categoryId: 'category-1', confirmedOrdinary: true },
        ],
        skippedRows: [2],
      }),
    ).toEqual([
      {
        nativeId: 'bank-1',
        decision: 'import',
        categoryId: 'category-1',
        confirmedOrdinary: true,
      },
      { nativeId: 'bank-2', decision: 'skip' },
      {
        nativeId: 'bank-3',
        decision: 'import',
        categoryId: 'category-1',
        confirmedOrdinary: true,
      },
    ]);
  });

  it('accepts uncategorized selections', () => {
    expect(
      buildStatementDecisions(rows.slice(0, 1), {
        groups: [{ rows: [1] }],
        skippedRows: [],
      }),
    ).toEqual([{ nativeId: 'bank-1', decision: 'import' }]);
  });

  it.each([
    { groups: [{ rows: [1, 1] }], skippedRows: [2, 3] },
    { groups: [{ rows: [1, 2] }], skippedRows: [] },
    { groups: [{ rows: [1, 2, 4] }], skippedRows: [] },
    { groups: [{ rows: [1, 2, 3] }], skippedRows: [3] },
  ])('rejects incomplete, repeated or out-of-range selections', (selection) => {
    expect(() => buildStatementDecisions(rows, selection)).toThrow();
  });
});
