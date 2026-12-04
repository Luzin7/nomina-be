import { TransactionType } from '@constants/enums';
import { normaliseMerchant } from '@shared/utils/normalise-merchant';

type ReviewRow = {
  description: string;
  amountCents: number;
  alerts: readonly string[];
  match: { classification: string };
};

export type MerchantLookupKey = {
  merchantKey: string;
  type: TransactionType.INCOME | TransactionType.EXPENSE;
};

export function merchantLookupKeys(
  rows: readonly ReviewRow[],
): MerchantLookupKey[] {
  const found = new Map<string, MerchantLookupKey>();
  for (const row of rows) {
    if (
      row.alerts.length ||
      row.match.classification !== 'new' ||
      row.amountCents === 0
    )
      continue;
    const merchantKey = normaliseMerchant(row.description);
    if (!merchantKey) continue;
    const type =
      row.amountCents > 0 ? TransactionType.INCOME : TransactionType.EXPENSE;
    found.set(JSON.stringify([merchantKey, type]), { merchantKey, type });
  }
  return [...found.values()];
}

export function merchantLookupKey(row: ReviewRow): MerchantLookupKey | null {
  return merchantLookupKeys([row])[0] ?? null;
}
