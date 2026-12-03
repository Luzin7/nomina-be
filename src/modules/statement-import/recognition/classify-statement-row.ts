interface StatementAmountDate {
  date: string;
  amountCents: number;
}

interface StatementRow extends StatementAmountDate {
  nativeId: string | null;
}

interface ClassificationInput {
  row: StatementRow;
  imported: StatementRow[];
  ledger: StatementAmountDate[];
  nativeIdsVerified?: boolean;
}

type Classification = 'new' | 'already_imported' | 'ambiguous' | 'conflict';

function sameAmountAndDate(
  a: StatementAmountDate,
  b: StatementAmountDate,
): boolean {
  return a.date === b.date && a.amountCents === b.amountCents;
}

export function classifyStatementRow({
  row,
  imported,
  ledger,
  nativeIdsVerified = false,
}: ClassificationInput): Classification {
  const identicalIds = row.nativeId
    ? imported.filter((candidate) => candidate.nativeId === row.nativeId)
    : [];

  if (identicalIds.length > 0) {
    if (identicalIds.some((candidate) => !sameAmountAndDate(row, candidate)))
      return 'conflict';
    return nativeIdsVerified ? 'already_imported' : 'ambiguous';
  }

  if (
    [...imported, ...ledger].some((candidate) =>
      sameAmountAndDate(row, candidate),
    )
  ) {
    return 'ambiguous';
  }

  return 'new';
}
