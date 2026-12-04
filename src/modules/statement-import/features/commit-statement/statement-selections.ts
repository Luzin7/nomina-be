import { StatementRowDecisionError } from '@modules/statement-import/errors/statement-commit.error';
import { type StatementDecision } from '@modules/statement-import/repositories/statement-commit.repository';

export type StatementSelections = {
  groups: Array<{
    rows: number[];
    categoryId?: string;
    categorySource?: 'user_selected' | 'merchant_history';
    confirmedOrdinary?: boolean;
    confirmedDistinct?: boolean;
  }>;
  skippedRows: number[];
  linkedRows?: Array<{ row: number; transactionId: string }>;
};

export function buildStatementDecisions(
  rows: readonly { nativeId: string }[],
  selection: StatementSelections,
): StatementDecision[] {
  if (
    rows.length === 0 ||
    rows.length > 10_000 ||
    selection.groups.length > 1_000
  )
    throw new StatementRowDecisionError();
  const decisions: Array<StatementDecision | undefined> = new Array(
    rows.length,
  );
  const assign = (
    number: number,
    decision: Omit<StatementDecision, 'nativeId'>,
  ) => {
    if (
      !Number.isInteger(number) ||
      number < 1 ||
      number > rows.length ||
      decisions[number - 1]
    )
      throw new StatementRowDecisionError();
    decisions[number - 1] = {
      nativeId: rows[number - 1].nativeId,
      ...decision,
    };
  };
  for (const group of selection.groups) {
    for (const number of group.rows)
      assign(number, {
        decision: 'import',
        ...(group.categoryId ? { categoryId: group.categoryId } : {}),
        ...(group.categorySource
          ? { categorySource: group.categorySource }
          : {}),
        ...(group.confirmedOrdinary ? { confirmedOrdinary: true } : {}),
        ...(group.confirmedDistinct ? { confirmedDistinct: true } : {}),
      });
  }
  for (const number of selection.skippedRows)
    assign(number, { decision: 'skip' });
  const linkedIds = new Set<string>();
  for (const link of selection.linkedRows ?? []) {
    if (!link.transactionId || linkedIds.has(link.transactionId))
      throw new StatementRowDecisionError();
    linkedIds.add(link.transactionId);
    assign(link.row, { decision: 'link', transactionId: link.transactionId });
  }
  if (decisions.filter(Boolean).length !== rows.length)
    throw new StatementRowDecisionError();
  return decisions as StatementDecision[];
}
