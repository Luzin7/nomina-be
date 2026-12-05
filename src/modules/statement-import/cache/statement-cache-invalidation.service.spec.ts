import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { StatementCacheInvalidationService } from './statement-cache-invalidation.service';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

describe('statement cache invalidation', () => {
  const repository = {
    findPending: jest.fn(),
    acknowledge: jest.fn(),
  } as unknown as jest.Mocked<StatementCacheInvalidationRepository>;
  const cache = {
    isEnabled: true,
    incrementCounter: jest.fn(),
  } as unknown as jest.Mocked<CacheProvider>;
  const service = new StatementCacheInvalidationService(repository, cache);

  beforeEach(() => {
    jest.resetAllMocks();
    repository.findPending
      .mockResolvedValueOnce(['batch-1'])
      .mockResolvedValue([]);
    cache.incrementCounter.mockResolvedValue(42);
  });

  it('acknowledges only after all cache generations are advanced', async () => {
    expect(await service.execute('workspace-1')).toEqual({ status: 'clean' });
    expect(
      cache.incrementCounter.mock.calls.map(([key]) => key).sort(),
    ).toEqual([
      'cache-gen:category:workspace-1',
      'cache-gen:report:structure:workspace-1',
      'cache-gen:report:workspace-1',
    ]);
    expect(repository.acknowledge).toHaveBeenCalledWith('workspace-1', [
      'batch-1',
    ]);
  });

  it('leaves the batch pending when any counter fails', async () => {
    cache.incrementCounter.mockResolvedValueOnce(null);
    expect(await service.execute('workspace-1')).toEqual({ status: 'pending' });
    expect(repository.acknowledge).not.toHaveBeenCalled();
  });

  it('leaves the batch pending when a counter throws', async () => {
    cache.incrementCounter.mockRejectedValueOnce(new Error('offline'));
    expect(await service.execute('workspace-1')).toEqual({ status: 'pending' });
    expect(repository.acknowledge).not.toHaveBeenCalled();
  });

  it('times out without acknowledging a stalled cache', async () => {
    jest.useFakeTimers();
    cache.incrementCounter.mockImplementationOnce(() => new Promise(() => {}));
    try {
      const result = service.execute('workspace-1');
      await jest.advanceTimersByTimeAsync(3000);
      expect(await result).toEqual({ status: 'pending' });
      expect(repository.acknowledge).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not acknowledge when caching is disabled', async () => {
    Object.defineProperty(cache, 'isEnabled', {
      value: false,
      configurable: true,
    });
    try {
      expect(await service.execute('workspace-1')).toEqual({
        status: 'disabled',
      });
      expect(repository.acknowledge).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(cache, 'isEnabled', {
        value: true,
        configurable: true,
      });
    }
  });

  it('reports another batch that arrived while invalidation was running', async () => {
    repository.findPending
      .mockReset()
      .mockResolvedValueOnce(['batch-1'])
      .mockResolvedValueOnce(['batch-2']);
    expect(await service.execute('workspace-1')).toEqual({ status: 'pending' });
    expect(repository.acknowledge).toHaveBeenCalledWith('workspace-1', [
      'batch-1',
    ]);
  });
});
