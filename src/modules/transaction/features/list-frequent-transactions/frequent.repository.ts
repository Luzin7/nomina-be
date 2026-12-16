export type FrequentRow = {
  title: string;
  accountId: string;
  categoryId: string;
  amount: number;
  date: Date;
};
export abstract class FrequentRepository {
  abstract findRecent(workspaceId: string): Promise<FrequentRow[]>;
}
