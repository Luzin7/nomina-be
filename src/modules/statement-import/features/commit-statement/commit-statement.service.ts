import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { StatementCacheInvalidationError } from '@modules/statement-import/errors/statement-cache-invalidation.error';
import { StatementCommitUnavailableError } from '@modules/statement-import/errors/statement-commit.error';
import {
  StatementCommitRepository,
  type StatementCommitRequest,
  type StatementCommitResult,
} from '@modules/statement-import/repositories/statement-commit.repository';
import { Injectable } from '@nestjs/common';
import { reportThrottled } from '@shared/cache/report-throttle';
import { DomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';

export type StatementCommitResponse = StatementCommitResult & {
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
  ): Promise<Either<Error, StatementCommitResponse>> {
    const result = await this.persist(request);
    if (result.isLeft()) return left(result.value);
    return right(await this.complete(request.workspaceId, result.value));
  }

  async persist(
    request: StatementCommitRequest,
  ): Promise<Either<Error, StatementCommitResult>> {
    try {
      return right(await this.repository.execute(request));
    } catch (error) {
      if (error instanceof DomainError) return left(error);
      const failure = new StatementCommitUnavailableError();
      reportThrottled('statement-import:commit', failure, {
        extra: {
          errorClass:
            error instanceof Error ? error.constructor.name : 'unknown',
        },
      });
      return left(failure);
    }
  }

  async complete(
    workspaceId: string,
    committed: StatementCommitResult,
  ): Promise<StatementCommitResponse> {
    try {
      const cache = await this.invalidation.execute(workspaceId);
      return { ...committed, cacheStatus: cache.status };
    } catch {
      reportThrottled(
        'statement-import:cache',
        new StatementCacheInvalidationError(),
        { extra: { workspaceId } },
      );
      return { ...committed, cacheStatus: 'pending' };
    }
  }
}
