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
  kind: 'ordinary' as const,
  updatedAt: null,
};

describe('statement preview matches', () => {
  it('marks same-day same-amount candidates as ambiguous without discarding the row', () => {
    expect(groupStatementMatches([row], [candidate])).toEqual([
      {
        ...row,
        alerts: [],
        match: {
          classification: 'ambiguous',
          candidateCount: 1,
          suspectedKinds: ['ordinary'],
          candidates: [
            {
              id: 'tx-1',
              title: 'Padaria antiga',
              status: 'COMPLETED',
              kind: 'ordinary',
              date: '2026-11-30',
            },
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
      suspectedKinds: [],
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

  it('reports a card payment even when it is beyond the three visible candidates', () => {
    const candidates = [
      candidate,
      { ...candidate, id: 'a' },
      { ...candidate, id: 'b' },
      { ...candidate, id: 'c', kind: 'card_payment' as const },
    ];
    const [result] = groupStatementMatches([row], candidates);
    expect(result.match.candidates).toHaveLength(3);
    expect(result.match.suspectedKinds).toContain('card_payment');
  });

  it('finds a transfer on an adjacent day without matching ordinary expenses across days', () => {
    const rows = [{ ...row, date: '2026-12-01' }];
    const candidates = [
      { ...candidate, id: 'ordinary' },
      { ...candidate, id: 'transfer', kind: 'own_transfer' as const },
    ];
    const [result] = groupStatementMatches(rows, candidates);
    expect(result.match.candidateCount).toBe(1);
    expect(result.match.candidates[0]).toMatchObject({
      id: 'transfer',
      kind: 'own_transfer',
    });
  });

  it('flags a possible invoice payment even without a ledger match', () => {
    const [result] = groupStatementMatches(
      [{ ...row, description: 'Pagamento Fatura Cartão' }],
      [],
    );
    expect(result.alerts).toContain('possible_card_payment');
    expect(result.match.classification).toBe('new');
  });
});
