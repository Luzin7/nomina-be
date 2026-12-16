import { FrequentRepository } from '@modules/transaction/features/list-frequent-transactions/frequent.repository';
import { ListFrequentTransactionsService } from '@modules/transaction/features/list-frequent-transactions/list-frequent-transactions.service';

describe('ListFrequentTransactionsService', () => {
  const repository: jest.Mocked<FrequentRepository> = { findRecent: jest.fn() };
  const service = new ListFrequentTransactionsService(repository);
  beforeEach(() => jest.resetAllMocks());
  it('returns empty for no repeated transactions', async () => {
    repository.findRecent.mockResolvedValue([]);
    expect(await service.execute('ws')).toEqual([]);
    expect(repository.findRecent).toHaveBeenCalledWith('ws');
  });
  it('returns at most five most frequent groups', async () => {
    const date = new Date('2026-12-01T00:00:00Z');
    repository.findRecent.mockResolvedValue(
      Array.from({ length: 6 }, (_, i) =>
        Array.from({ length: i + 2 }, () => ({
          title: `Store ${i}`,
          accountId: 'a',
          categoryId: 'c',
          amount: 100,
          date,
        })),
      ).flat(),
    );
    const result = await service.execute('ws');
    expect(result.map((item) => item.count)).toEqual([7, 6, 5, 4, 3]);
    expect(result.map((item) => item.title)).toEqual([
      'Store 5',
      'Store 4',
      'Store 3',
      'Store 2',
      'Store 1',
    ]);
  });
  it('uses the middle amount for an odd group with an outlier', async () => {
    const date = new Date('2026-12-01T00:00:00Z');
    repository.findRecent.mockResolvedValue(
      [100, 200, 999999].map((amount) => ({
        title: 'Cafe',
        accountId: 'a',
        categoryId: 'c',
        amount,
        date,
      })),
    );
    expect((await service.execute('ws'))[0].amountCents).toBe(200);
  });
  it('groups normalized names and uses integer median and deterministic ties', async () => {
    const date = new Date('2026-12-01T00:00:00Z');
    repository.findRecent.mockResolvedValue([
      { title: 'Z', accountId: 'a', categoryId: 'c', amount: 100, date },
      { title: 'Café', accountId: 'a', categoryId: 'c', amount: 101, date },
      { title: 'Cafe', accountId: 'a', categoryId: 'c', amount: 102, date },
      { title: 'z', accountId: 'a', categoryId: 'c', amount: 200, date },
    ]);
    expect(await service.execute('ws')).toEqual([
      {
        title: 'Café',
        accountId: 'a',
        categoryId: 'c',
        amountCents: 102,
        type: 'EXPENSE',
        count: 2,
      },
      {
        title: 'Z',
        accountId: 'a',
        categoryId: 'c',
        amountCents: 150,
        type: 'EXPENSE',
        count: 2,
      },
    ]);
  });
});
