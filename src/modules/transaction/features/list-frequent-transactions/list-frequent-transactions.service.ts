import {
  FrequentRepository,
  FrequentRow,
} from '@modules/transaction/features/list-frequent-transactions/frequent.repository';
import { Injectable } from '@nestjs/common';
import { normaliseMerchant } from '@shared/utils/normalise-merchant';

type Group = { row: FrequentRow; amounts: number[]; key: string };
@Injectable()
export class ListFrequentTransactionsService {
  constructor(private readonly repository: FrequentRepository) {}
  async execute(workspaceId: string) {
    const rows = await this.repository.findRecent(workspaceId);
    const groups = new Map<string, Group>();
    for (const row of rows) {
      const key = JSON.stringify([
        normaliseMerchant(row.title),
        row.categoryId,
        row.accountId,
      ]);
      const group = groups.get(key);
      if (group) {
        group.amounts.push(row.amount);
        continue;
      }
      groups.set(key, { row, amounts: [row.amount], key });
    }
    return [...groups.values()]
      .filter((group) => group.amounts.length >= 2)
      .sort(
        (a, b) =>
          b.amounts.length - a.amounts.length ||
          b.row.date.getTime() - a.row.date.getTime() ||
          a.key.localeCompare(b.key, 'en'),
      )
      .slice(0, 5)
      .map(({ row, amounts }) => {
        const values = amounts.toSorted((a, b) => a - b);
        const middle = Math.floor(values.length / 2);
        const amountCents =
          values.length % 2
            ? values[middle]
            : Math.round((values[middle - 1] + values[middle]) / 2);
        return {
          title: row.title,
          accountId: row.accountId,
          categoryId: row.categoryId,
          amountCents,
          type: 'EXPENSE' as const,
          count: values.length,
        };
      });
  }
}
