import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { StatementCacheInvalidationError } from '@modules/statement-import/errors/statement-cache-invalidation.error';
import {
  StatementCommitRepository,
  type StatementCommitRequest,
  type StatementCommitResult,
} from '@modules/statement-import/repositories/statement-commit.repository';
import { Injectable } from '@nestjs/common';
import { reportThrottled } from '@shared/cache/report-throttle';
import { DomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';

type Response = StatementCommitResult & {
  cacheStatus: 'clean' | 'pending' | 'disabled';
};

@Injectable()
export class CommitStatementService {
  constructor(
    private readonly repository: StatementCommitRepository,
    private readonly invalidation: StatementCacheInvalidationService,
  ) {}

  async execute(
    request: StatementCommitRequest,
  ): Promise<Either<Error, Response>> {
    let committed: StatementCommitResult;
    try {
      committed = await this.repository.execute(request);
    } catch (error) {
      if (error instanceof DomainError) return left(error);
      throw error;
    }
    try {
      const cache = await this.invalidation.execute(request.workspaceId);
      return right({ ...committed, cacheStatus: cache.status });
    } catch {
      reportThrottled(
        'statement-import:cache',
        new StatementCacheInvalidationError(),
        { extra: { workspaceId: request.workspaceId } },
      );
      return right({ ...committed, cacheStatus: 'pending' });
    }
  }
}
