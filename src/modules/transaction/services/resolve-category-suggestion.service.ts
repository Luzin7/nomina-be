import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { NoFallbackCategoryError } from '@modules/transaction/errors/NoFallbackCategoryError';
import {
  CategorySuggestionRepository,
  SuggestionCategory,
  SuggestionHistory,
  SuggestionType,
} from '@modules/transaction/services/contracts/CategorySuggestionRepository';
import { suggestCategoryNameByKeyword } from '@modules/transaction/services/category-keyword-rules';
import { Injectable } from '@nestjs/common';
import { Either, left, right } from '@shared/core/errors/Either';
import { normaliseMerchant } from '@shared/utils/normalise-merchant';

type Item = { title: string; type: SuggestionType };
export type CategoryResolution = {
  categoryId: string;
  confidence: 'high' | 'medium' | 'fallback';
  source: 'system_transfer' | 'history' | 'keyword' | 'fallback';
};
type Candidates = {
  categories: SuggestionCategory[];
  history: SuggestionHistory[];
};

@Injectable()
export class ResolveCategorySuggestionService {
  constructor(private readonly repository: CategorySuggestionRepository) {}

  async execute(
    workspaceId: string,
    items: Item[],
  ): Promise<Either<NoFallbackCategoryError, CategoryResolution[]>> {
    if (!items.length) return right([]);
    const candidates = await this.repository.findCandidates(workspaceId);
    const resolutions: CategoryResolution[] = [];
    for (const item of items) {
      const resolved = this.resolve(item, candidates);
      if (!resolved) return left(new NoFallbackCategoryError());
      resolutions.push(resolved);
    }
    return right(resolutions);
  }

  private resolve(
    item: Item,
    { categories, history }: Candidates,
  ): CategoryResolution | null {
    if (item.type === 'TRANSFER')
      return {
        categoryId: SYSTEM_CATEGORY.TRANSFER.id,
        confidence: 'high',
        source: 'system_transfer',
      };
    const visible = categories.filter(
      (category) => category.type === item.type,
    );
    const match = history.find(
      (entry) =>
        entry.type === item.type &&
        normaliseMerchant(entry.title) === normaliseMerchant(item.title) &&
        visible.some((category) => category.id === entry.categoryId),
    );
    if (match)
      return {
        categoryId: match.categoryId,
        confidence: 'high',
        source: 'history',
      };
    const suggested = suggestCategoryNameByKeyword(item.title, item.type);
    const keyword = visible.find(
      (category) =>
        normaliseMerchant(category.name) === normaliseMerchant(suggested ?? ''),
    );
    if (keyword)
      return {
        categoryId: keyword.id,
        confidence: 'medium',
        source: 'keyword',
      };
    const preferred = item.type === 'EXPENSE' ? 'Outros Gastos' : 'Outros';
    const fallback =
      visible.find(
        (category) =>
          normaliseMerchant(category.name) === normaliseMerchant(preferred),
      ) ?? visible.toSorted((a, b) => this.compareById(a, b))[0];
    if (!fallback) return null;
    return {
      categoryId: fallback.id,
      confidence: 'fallback',
      source: 'fallback',
    };
  }

  private compareById(a: SuggestionCategory, b: SuggestionCategory): number {
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  }
}
