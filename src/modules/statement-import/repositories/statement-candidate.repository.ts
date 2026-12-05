export type CandidateRange = {
  workspaceId: string;
  accountId: string;
  timezone: string;
  startDate: string;
  endDate: string;
};

export type StatementCandidate = {
  id: string;
  date: string;
  amountCents: number;
  title: string;
  status: string;
  kind: 'ordinary' | 'own_transfer' | 'card_payment';
  updatedAt: Date | null;
};

export abstract class StatementCandidateRepository {
  abstract findCandidates(range: CandidateRange): Promise<StatementCandidate[]>;
}
