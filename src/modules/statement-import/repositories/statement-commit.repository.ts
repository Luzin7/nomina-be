export type StatementDecision = {
  nativeId: string;
  decision: 'import' | 'skip' | 'link' | 'transfer';
  transactionId?: string;
  investmentAccountId?: string;
  investmentBalanceMode?: 'apply' | 'preserve_current';
  expectedInvestmentBalanceCents?: number;
  categoryId?: string;
  categorySource?: 'user_selected' | 'merchant_history';
  confirmedOrdinary?: boolean;
  confirmedDistinct?: boolean;
};

export type StatementCommitRequest = {
  workspaceId: string;
  accountId: string;
  actorId: string;
  file: Uint8Array;
  reviewToken: string;
  balanceMode: 'apply' | 'preserve_current';
  decisions: StatementDecision[];
};

export type StatementCommitResult = {
  batchId: string;
  replayed: boolean;
  importedCount?: number;
  linkedCount?: number;
};

export abstract class StatementCommitRepository {
  abstract execute(
    request: StatementCommitRequest,
  ): Promise<StatementCommitResult>;
}
