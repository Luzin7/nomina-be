import { classifyStatementRow } from './classify-statement-row';

const row = { date: '2026-11-30', amountCents: -2000, nativeId: 'bank-1' };

describe('classify statement row', () => {
  it('marks an identical imported bank identity as already imported', () => {
    expect(
      classifyStatementRow({
        row,
        imported: [{ ...row }],
        ledger: [],
        nativeIdsVerified: true,
      }),
    ).toBe('already_imported');
  });

  it('requires review when native IDs have not been validated for the source', () => {
    expect(
      classifyStatementRow({ row, imported: [{ ...row }], ledger: [] }),
    ).toBe('ambiguous');
  });

  it('requires review when the same identity has different values', () => {
    expect(
      classifyStatementRow({
        row,
        imported: [{ ...row, amountCents: -3000 }],
        ledger: [],
      }),
    ).toBe('conflict');
  });

  it('detects conflicting records sharing the same identity', () => {
    expect(
      classifyStatementRow({
        row,
        imported: [{ ...row }, { ...row, amountCents: -3000 }],
        ledger: [],
        nativeIdsVerified: true,
      }),
    ).toBe('conflict');
  });

  it('requires review when different identities have the same date and value', () => {
    expect(
      classifyStatementRow({
        row,
        imported: [{ ...row, nativeId: 'bank-2' }],
        ledger: [],
      }),
    ).toBe('ambiguous');
  });

  it('requires review for a manually recorded candidate', () => {
    expect(
      classifyStatementRow({
        row,
        imported: [],
        ledger: [{ date: row.date, amountCents: row.amountCents }],
      }),
    ).toBe('ambiguous');
  });

  it('does not silently discard rows without a stable native identity', () => {
    expect(
      classifyStatementRow({
        row: { ...row, nativeId: null },
        imported: [{ ...row, nativeId: null }],
        ledger: [],
      }),
    ).toBe('ambiguous');
  });

  it('marks an unmatched row as new', () => {
    expect(classifyStatementRow({ row, imported: [], ledger: [] })).toBe('new');
  });
});
