import { ResolveCategorySuggestionService } from './resolve-category-suggestion.service';
import { CategorySuggestionRepository } from './contracts/CategorySuggestionRepository';
import { NoFallbackCategoryError } from '@modules/transaction/errors/NoFallbackCategoryError';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';

describe('ResolveCategorySuggestionService', () => {
  const repository: jest.Mocked<CategorySuggestionRepository> = {
    findCandidates: jest.fn(),
  };
  const service = new ResolveCategorySuggestionService(repository);
  beforeEach(() => jest.resetAllMocks());
  it('returns an empty result without querying candidates', async () => {
    const result = await service.execute('ws', []);
    expect(result.value).toEqual([]);
    expect(repository.findCandidates).not.toHaveBeenCalled();
  });
  it('prefers recent matching history over keywords', async () => {
    repository.findCandidates.mockResolvedValue({
      categories: [
        { id: 'a', name: 'Delivery', type: 'EXPENSE' },
        { id: 'b', name: 'Outra', type: 'EXPENSE' },
      ],
      history: [{ title: 'IFÓOD', categoryId: 'b', type: 'EXPENSE' }],
    });
    const result = await service.execute('ws', [
      { title: 'ifood', type: 'EXPENSE' },
    ]);
    expect(result.value).toEqual([
      { categoryId: 'b', confidence: 'high', source: 'history' },
    ]);
    expect(repository.findCandidates).toHaveBeenCalledTimes(1);
  });
  it('uses keyword, then named fallback and finally lowest id', async () => {
    repository.findCandidates.mockResolvedValue({
      categories: [
        { id: 'z', name: 'Outros Gastos', type: 'EXPENSE' },
        { id: 'd', name: 'Delivery', type: 'EXPENSE' },
        { id: 'b', name: 'Income B', type: 'INCOME' },
        { id: 'a', name: 'Income A', type: 'INCOME' },
      ],
      history: [],
    });
    const result = await service.execute('ws', [
      { title: 'ifood', type: 'EXPENSE' },
      { title: 'unknown', type: 'EXPENSE' },
      { title: 'unknown', type: 'INCOME' },
      { title: 'x', type: 'TRANSFER' },
    ]);
    expect(result.value).toEqual([
      { categoryId: 'd', confidence: 'medium', source: 'keyword' },
      { categoryId: 'z', confidence: 'fallback', source: 'fallback' },
      { categoryId: 'a', confidence: 'fallback', source: 'fallback' },
      {
        categoryId: SYSTEM_CATEGORY.TRANSFER.id,
        confidence: 'high',
        source: 'system_transfer',
      },
    ]);
  });
  it('fails closed without a valid category', async () => {
    repository.findCandidates.mockResolvedValue({
      categories: [],
      history: [],
    });
    const result = await service.execute('ws', [
      { title: 'x', type: 'EXPENSE' },
    ]);
    expect(result.value).toBeInstanceOf(NoFallbackCategoryError);
  });
  it('does not use hidden or deleted categories from history', async () => {
    repository.findCandidates.mockResolvedValue({
      categories: [{ id: 'a', name: 'Outros Gastos', type: 'EXPENSE' }],
      history: [{ title: 'x', categoryId: 'gone', type: 'EXPENSE' }],
    });
    const result = await service.execute('ws', [
      { title: 'x', type: 'EXPENSE' },
    ]);
    expect(result.value).toEqual([
      { categoryId: 'a', confidence: 'fallback', source: 'fallback' },
    ]);
  });
});
