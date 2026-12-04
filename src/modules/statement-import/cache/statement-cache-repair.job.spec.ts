import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { StatementCacheRepairJob } from './statement-cache-repair.job';

describe('statement cache repair job', () => {
  const repository = {
    findPendingWorkspaces: jest.fn(),
  } as unknown as jest.Mocked<StatementCacheInvalidationRepository>;
  const invalidation = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<StatementCacheInvalidationService>;
  const job = new StatementCacheRepairJob(repository, invalidation);

  beforeEach(() => jest.resetAllMocks());

  it('returns clean when no imports need repair', async () => {
    repository.findPendingWorkspaces.mockResolvedValue([]);
    expect(await job.execute()).toEqual({ status: 'clean', processed: 0 });
    expect(invalidation.execute).not.toHaveBeenCalled();
    expect(repository.findPendingWorkspaces).toHaveBeenCalledTimes(1);
  });

  it('repairs pending workspaces and confirms the backlog is clear', async () => {
    repository.findPendingWorkspaces
      .mockResolvedValueOnce(['ws-1', 'ws-2'])
      .mockResolvedValueOnce([]);
    invalidation.execute.mockResolvedValue({ status: 'clean' });
    expect(await job.execute()).toEqual({ status: 'clean', processed: 2 });
    expect(invalidation.execute).toHaveBeenCalledTimes(2);
  });

  it('reports failure while a backlog remains', async () => {
    repository.findPendingWorkspaces.mockResolvedValue(['ws-1']);
    invalidation.execute.mockResolvedValue({ status: 'pending' });
    expect(await job.execute()).toEqual({ status: 'pending', processed: 1 });
  });

  it('leaves the durable backlog intact while caching is disabled', async () => {
    repository.findPendingWorkspaces.mockResolvedValue(['ws-1']);
    invalidation.execute.mockResolvedValue({ status: 'disabled' });
    expect(await job.execute()).toEqual({ status: 'disabled', processed: 1 });
  });

  it('surfaces a database failure', async () => {
    repository.findPendingWorkspaces.mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(job.execute()).rejects.toThrow('database unavailable');
  });
});
