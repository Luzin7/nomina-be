import { groupStatementMatches } from './group-statement-matches';

const row = {
  date: '2026-11-30',
  amountCents: -2000,
  nativeId: 'bank-1',
  description: 'Padaria',
};
const candidate = {
  id: 'tx-1',
  date: '2026-11-30',
  amountCents: -2000,
  title: 'Padaria antiga',
  status: 'COMPLETED',
  updatedAt: null,
};

describe('statement preview matches', () => {
  it('marks same-day same-amount candidates as ambiguous without discarding the row', () => {
    expect(groupStatementMatches([row], [candidate])).toEqual([
      {
        ...row,
        match: {
          classification: 'ambiguous',
          candidateCount: 1,
          candidates: [
            { id: 'tx-1', title: 'Padaria antiga', status: 'COMPLETED' },
          ],
        },
      },
    ]);
  });

  it('does not match a different day or direction', () => {
    const result = groupStatementMatches(
      [row],
      [
        { ...candidate, date: '2026-12-01' },
        { ...candidate, amountCents: 2000 },
      ],
    );
    expect(result[0].match).toEqual({
      classification: 'new',
      candidateCount: 0,
      candidates: [],
    });
  });

  it('reports the total without expanding all candidates in every row', () => {
    const candidates = Array.from({ length: 50 }, (_, index) => ({
      ...candidate,
      id: `id-${index}`,
    }));
    const result = groupStatementMatches([row], candidates);
    expect(result[0].match.candidateCount).toBe(50);
    expect(result[0].match.candidates).toHaveLength(3);
  });
});
