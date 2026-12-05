interface StatementAmountDate {
  date: string;
  amountCents: number;
}

interface StatementRow extends StatementAmountDate {
  nativeId: string | null;
}

interface ClassificationContext {
  imported: StatementRow[];
  ledger: StatementAmountDate[];
  nativeIdsVerified?: boolean;
}

interface ClassificationInput extends ClassificationContext {
  row: StatementRow;
}

type Classification = 'new' | 'already_imported' | 'ambiguous' | 'conflict';

function amountDateKey(row: StatementAmountDate): string {
  return `${row.date}|${row.amountCents}`;
}

export function createStatementClassifier({
  imported,
  ledger,
  nativeIdsVerified = false,
}: ClassificationContext): (row: StatementRow) => Classification {
  const identities = new Map<string, Set<string>>();
  const candidates = new Set<string>();

  for (const entry of [...imported, ...ledger]) {
    candidates.add(amountDateKey(entry));
  }

  for (const entry of imported) {
    if (!entry.nativeId) continue;
    const values = identities.get(entry.nativeId) ?? new Set<string>();
    values.add(amountDateKey(entry));
    identities.set(entry.nativeId, values);
  }

  return (row: StatementRow): Classification => {
    const key = amountDateKey(row);
    const identicalIds = row.nativeId
      ? identities.get(row.nativeId)
      : undefined;
    if (identicalIds) {
      if (identicalIds.size !== 1 || !identicalIds.has(key)) return 'conflict';
      return nativeIdsVerified ? 'already_imported' : 'ambiguous';
    }
    return candidates.has(key) ? 'ambiguous' : 'new';
  };
}

export function classifyStatementRow({
  row,
  ...context
}: ClassificationInput): Classification {
  return createStatementClassifier(context)(row);
}
