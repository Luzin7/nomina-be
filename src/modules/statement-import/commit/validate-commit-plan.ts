import {
  StatementBalanceChangedError,
  StatementBatchStateError,
  StatementPreviewChangedError,
  StatementHistoricalBalanceUnsupportedError,
  StatementRowDecisionError,
} from '@modules/statement-import/errors/statement-commit.error';
import { parseStatementDate } from '@modules/statement-import/parsers/statement-values';

type MatchClass = 'new' | 'ambiguous' | 'already_imported' | 'conflict';
type Decision = 'import' | 'skip' | null;
type CommitRow = {
  id: string;
  reviewedFingerprint: string;
  currentFingerprint: string;
  date: string;
  classification: MatchClass;
  decision: Decision;
  amountCents: bigint;
};
type CommitPlan = {
  batchStatus: string;
  expiresAt: Date;
  now: Date;
  expectedBalanceCents: bigint;
  currentBalanceCents: bigint;
  workspaceToday: string;
  balanceMode: 'apply' | 'preserve_current' | null;
  rows: CommitRow[];
};

const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

function assertCivilDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new StatementRowDecisionError();
  try {
    parseStatementDate(value.replaceAll('-', ''));
  } catch {
    throw new StatementRowDecisionError();
  }
}

function assertBatch(plan: CommitPlan): void {
  assertCivilDate(plan.workspaceToday);
  if (plan.balanceMode === 'preserve_current')
    throw new StatementHistoricalBalanceUnsupportedError();
  if (plan.balanceMode !== 'apply') throw new StatementRowDecisionError();
  if (
    plan.batchStatus !== 'preview' ||
    !Number.isFinite(plan.expiresAt.getTime()) ||
    !Number.isFinite(plan.now.getTime()) ||
    plan.expiresAt <= plan.now
  )
    throw new StatementBatchStateError();
  if (plan.expectedBalanceCents !== plan.currentBalanceCents)
    throw new StatementBalanceChangedError();
}

function isSafe(value: bigint): boolean {
  return value >= -MAX_SAFE_CENTS && value <= MAX_SAFE_CENTS;
}

function assertRow(row: CommitRow, seen: Set<string>): void {
  assertCivilDate(row.date);
  if (
    !row.id ||
    seen.has(row.id) ||
    !['new', 'ambiguous', 'already_imported', 'conflict'].includes(
      row.classification,
    )
  )
    throw new StatementRowDecisionError();
  seen.add(row.id);
  if (
    !row.reviewedFingerprint ||
    row.reviewedFingerprint !== row.currentFingerprint
  )
    throw new StatementPreviewChangedError();
  if (row.decision !== 'import' && row.decision !== 'skip')
    throw new StatementRowDecisionError();
  if (row.decision === 'skip') return;
  if (
    row.classification === 'already_imported' ||
    row.classification === 'conflict' ||
    row.amountCents === 0n ||
    !isSafe(row.amountCents)
  )
    throw new StatementRowDecisionError();
}

export function validateCommitPlan(plan: CommitPlan): {
  rowsToImport: string[];
  netCents: bigint;
} {
  assertBatch(plan);
  const seen = new Set<string>();
  const rowsToImport: string[] = [];
  let netCents = 0n;
  for (const row of plan.rows) {
    assertRow(row, seen);
    if (row.decision !== 'import') continue;
    rowsToImport.push(row.id);
    if (row.date <= plan.workspaceToday) netCents += row.amountCents;
  }
  if (
    !rowsToImport.length ||
    !isSafe(netCents) ||
    !isSafe(plan.currentBalanceCents + netCents)
  )
    throw new StatementRowDecisionError();
  return { rowsToImport, netCents };
}
