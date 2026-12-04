import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { StatementRowDecisionError } from '@modules/statement-import/errors/statement-commit.error';
import { StatementCommitRepository } from '@modules/statement-import/repositories/statement-commit.repository';
import { CommitStatementService } from './commit-statement.service';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

const input = {
  workspaceId: 'workspace-1',
  accountId: 'account-1',
  actorId: 'user-1',
  file: Buffer.from('example'),
  reviewToken: 'token',
  balanceMode: 'apply' as const,
  decisions: [],
};

describe('commit statement', () => {
  const repository = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<StatementCommitRepository>;
  const invalidation = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<StatementCacheInvalidationService>;
  const service = new CommitStatementService(repository, invalidation);

  beforeEach(() => {
    jest.resetAllMocks();
    repository.execute.mockResolvedValue({
      batchId: 'batch-1',
      replayed: false,
    });
    invalidation.execute.mockResolvedValue({ status: 'clean' });
  });

  it('invalidates financial and category reads after the commit', async () => {
    const result = await service.execute(input);
    expect(result.isRight()).toBe(true);
    expect(result.value).toEqual({
      batchId: 'batch-1',
      replayed: false,
      cacheStatus: 'clean',
    });
    expect(repository.execute).toHaveBeenCalledWith(input);
    expect(invalidation.execute).toHaveBeenCalledWith('workspace-1');
  });

  it('returns the pending cache state without pretending the import failed', async () => {
    invalidation.execute.mockResolvedValue({ status: 'pending' });
    const result = await service.execute(input);
    expect(result.isRight()).toBe(true);
    expect(result.value).toMatchObject({
      batchId: 'batch-1',
      cacheStatus: 'pending',
    });
  });

  it('keeps a successful import visible when the cache status cannot be read', async () => {
    invalidation.execute.mockRejectedValue(
      new Error('database connection lost after commit'),
    );
    const result = await service.execute(input);
    expect(result.isRight()).toBe(true);
    expect(result.value).toMatchObject({
      batchId: 'batch-1',
      cacheStatus: 'pending',
    });
  });

  it('retries cache invalidation on a repeated confirmation', async () => {
    repository.execute.mockResolvedValue({
      batchId: 'batch-1',
      replayed: true,
    });
    const result = await service.execute(input);
    expect(result.value).toMatchObject({
      batchId: 'batch-1',
      replayed: true,
      cacheStatus: 'clean',
    });
    expect(invalidation.execute).toHaveBeenCalledWith('workspace-1');
  });

  it('returns a validation failure without invalidating the cache', async () => {
    repository.execute.mockRejectedValue(new StatementRowDecisionError());
    const result = await service.execute(input);
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(StatementRowDecisionError);
    expect(invalidation.execute).not.toHaveBeenCalled();
  });

  it('returns a safe failure without leaking statement data from database errors', async () => {
    repository.execute.mockRejectedValue(new Error('private statement text'));
    const result = await service.execute(input);
    expect(result.isLeft()).toBe(true);
    expect(result.value).toMatchObject({
      name: 'StatementCommitUnavailableError',
    });
    expect((result.value as Error).message).not.toContain(
      'private statement text',
    );
    expect((result.value as Error).cause).toBeUndefined();
  });
});
