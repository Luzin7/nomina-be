import { createHash } from 'node:crypto';
import { type StatementCandidate } from '@modules/statement-import/repositories/statement-candidate.repository';
import { type MerchantCategory } from '@modules/statement-import/repositories/statement-merchant.repository';

type PreviewState = {
  workspaceId: string;
  accountId: string;
  balanceCents: bigint;
  timezone: string;
  file: Uint8Array;
  candidates: readonly StatementCandidate[];
  historyVersion?: number;
  suggestions?: readonly MerchantCategory[];
};

function compareCandidateIds(
  a: StatementCandidate,
  b: StatementCandidate,
): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function statementPreviewFingerprint(state: PreviewState): string {
  const hash = createHash('sha256');
  const fileHash = createHash('sha256').update(state.file).digest('hex');
  hash.update(
    JSON.stringify([
      'statement-preview-v1',
      state.workspaceId,
      state.accountId,
      state.balanceCents.toString(),
      state.timezone,
      fileHash,
      state.historyVersion ?? 0,
    ]),
  );
  const candidates = [...state.candidates].sort(compareCandidateIds);
  for (const candidate of candidates) {
    hash.update(
      JSON.stringify([
        candidate.id,
        candidate.date,
        candidate.amountCents,
        candidate.title,
        candidate.status,
        candidate.kind,
        candidate.updatedAt?.toISOString() ?? null,
      ]),
    );
  }
  const suggestions = (state.suggestions ?? [])
    .map(({ merchantKey, type, categoryId }) =>
      JSON.stringify([merchantKey, type, categoryId]),
    )
    .sort((a, b) => (a < b ? -1 : Number(a > b)));
  for (const suggestion of suggestions) hash.update(suggestion);
  return hash.digest('hex');
}
