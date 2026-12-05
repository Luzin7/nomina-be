import { validateCommitPlan } from './validate-commit-plan';

const base = () => ({
  batchStatus: 'preview' as const,
  expiresAt: new Date('2026-12-04T12:00:00Z'),
  now: new Date('2026-12-03T12:00:00Z'),
  expectedBalanceCents: 100_000n,
  currentBalanceCents: 100_000n,
  workspaceToday: '2026-12-03',
  balanceMode: 'apply' as const,
  rows: [
    {
      id: 'row-1',
      reviewedFingerprint: 'version-1',
      currentFingerprint: 'version-1',
      date: '2026-11-30',
      classification: 'new' as const,
      decision: 'import' as const,
      amountCents: -8490n,
    },
    {
      id: 'row-2',
      reviewedFingerprint: 'version-2',
      currentFingerprint: 'version-2',
      date: '2026-11-30',
      classification: 'ambiguous' as const,
      decision: 'skip' as const,
      amountCents: -2000n,
    },
  ],
});

describe('validate commit plan', () => {
  it('returns only the rows explicitly selected and their exact net effect', () => {
    const result = validateCommitPlan(base());
    expect(result).toEqual({ rowsToImport: ['row-1'], netCents: -8490n });
  });

  it('does not apply future transactions to the current balance', () => {
    const request = base();
    const rows = [{ ...request.rows[0], date: '2026-12-04' }];
    expect(validateCommitPlan({ ...request, rows })).toEqual({
      rowsToImport: ['row-1'],
      netCents: 0n,
    });
  });

  it('blocks historical imports that must preserve the current balance until supported', () => {
    expect(() =>
      validateCommitPlan({ ...base(), balanceMode: 'preserve_current' }),
    ).toThrow();
  });

  it('requires an explicit balance mode', () => {
    expect(() =>
      validateCommitPlan({ ...base(), balanceMode: null }),
    ).toThrow();
  });

  it('rejects an outdated account balance', () => {
    expect(() =>
      validateCommitPlan({ ...base(), currentBalanceCents: 99_999n }),
    ).toThrow('saldo');
  });

  it.each(['committed', 'cancelled', 'expired', 'rolled_back'])(
    'rejects a batch in %s state',
    (batchStatus) => {
      expect(() => validateCommitPlan({ ...base(), batchStatus })).toThrow();
    },
  );

  it('rejects a preview that expired at the current instant', () => {
    expect(() =>
      validateCommitPlan({ ...base(), now: new Date('2026-12-04T12:00:00Z') }),
    ).toThrow();
  });

  it('rejects changed matches even when the account balance is unchanged', () => {
    const request = base();
    const rows = [
      {
        ...request.rows[1],
        currentFingerprint: 'version-3',
        decision: 'import' as const,
      },
    ];
    expect(() => validateCommitPlan({ ...request, rows })).toThrow();
  });

  it('rejects an ambiguous row without an explicit decision', () => {
    const request = base();
    const rows = [{ ...request.rows[1], decision: null }];
    expect(() => validateCommitPlan({ ...request, rows })).toThrow();
  });

  it('rejects an attempt to import an already imported row', () => {
    const request = base();
    const rows = [
      { ...request.rows[0], classification: 'already_imported' as const },
    ];
    expect(() => validateCommitPlan({ ...request, rows })).toThrow();
  });

  it('rejects conflicting bank identifiers even when selected', () => {
    const request = base();
    const rows = [{ ...request.rows[0], classification: 'conflict' as const }];
    expect(() => validateCommitPlan({ ...request, rows })).toThrow();
  });

  it('rejects zero values and balances outside the safe integer range', () => {
    const request = base();
    expect(() =>
      validateCommitPlan({
        ...request,
        rows: [{ ...request.rows[0], amountCents: 0n }],
      }),
    ).toThrow();
    const max = BigInt(Number.MAX_SAFE_INTEGER);
    expect(() =>
      validateCommitPlan({
        ...request,
        currentBalanceCents: max,
        expectedBalanceCents: max,
        rows: [{ ...request.rows[0], amountCents: 1n }],
      }),
    ).toThrow();
  });

  it('rejects invalid civil dates in the workspace and rows', () => {
    const request = base();
    expect(() =>
      validateCommitPlan({ ...request, workspaceToday: '2026-02-30' }),
    ).toThrow();
    expect(() =>
      validateCommitPlan({
        ...request,
        rows: [{ ...request.rows[0], date: '2026-02-30' }],
      }),
    ).toThrow();
  });

  it('rejects duplicate row identifiers and empty imports', () => {
    const request = base();
    expect(() =>
      validateCommitPlan({
        ...request,
        rows: [request.rows[0], request.rows[0]],
      }),
    ).toThrow();
    expect(() =>
      validateCommitPlan({ ...request, rows: [request.rows[1]] }),
    ).toThrow();
  });
});
