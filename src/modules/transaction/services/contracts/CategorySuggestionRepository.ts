export type SuggestionType = 'EXPENSE' | 'INCOME' | 'TRANSFER';
export type SuggestionCategory = { id: string; name: string; type: string };
export type SuggestionHistory = {
  title: string;
  categoryId: string;
  type: string;
};
export abstract class CategorySuggestionRepository {
  abstract findCandidates(workspaceId: string): Promise<{
    categories: SuggestionCategory[];
    history: SuggestionHistory[];
  }>;
}
