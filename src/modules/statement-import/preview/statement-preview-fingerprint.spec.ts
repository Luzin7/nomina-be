import { statementPreviewFingerprint } from './statement-preview-fingerprint';

const candidate = {
  id: 'tx-1',
  date: '2026-11-30',
  amountCents: -2000,
  title: 'Example',
  status: 'COMPLETED',
  kind: 'ordinary' as const,
  updatedAt: null,
};

const input = () => ({
  workspaceId: 'workspace-1',
  accountId: 'account-1',
  balanceCents: 10000n,
  timezone: 'America/Recife',
  file: Buffer.from('statement'),
  candidates: [candidate, { ...candidate, id: 'tx-2' }],
});

describe('statement preview fingerprint', () => {
  it('is independent of database result order', () => {
    const value = input();
    expect(statementPreviewFingerprint(value)).toBe(
      statementPreviewFingerprint({
        ...value,
        candidates: [...value.candidates].reverse(),
      }),
    );
  });

  it('changes when any reviewed state changes', () => {
    const value = input();
    const initial = statementPreviewFingerprint(value);
    const changes = [
      { ...value, workspaceId: 'workspace-2' },
      { ...value, accountId: 'account-2' },
      { ...value, balanceCents: 9999n },
      { ...value, timezone: 'UTC' },
      { ...value, file: Buffer.from('another statement') },
      { ...value, candidates: value.candidates.slice(0, 1) },
      {
        ...value,
        candidates: [candidate, { ...candidate, id: 'tx-2', title: 'Changed' }],
      },
      {
        ...value,
        candidates: [
          candidate,
          { ...candidate, id: 'tx-2', kind: 'card_payment' as const },
        ],
      },
      {
        ...value,
        candidates: [
          candidate,
          {
            ...candidate,
            id: 'tx-2',
            updatedAt: new Date('2026-12-01T00:00:00Z'),
          },
        ],
      },
    ];
    for (const changed of changes)
      expect(statementPreviewFingerprint(changed)).not.toBe(initial);
  });
});
