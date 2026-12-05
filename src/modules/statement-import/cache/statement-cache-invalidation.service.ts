import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { categoryGenerationKey } from '@modules/category/services/category-list-cache';
import { StatementCacheInvalidationError } from '@modules/statement-import/errors/statement-cache-invalidation.error';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { Injectable } from '@nestjs/common';
import { reportThrottled } from '@shared/cache/report-throttle';
import {
  ledgerGenerationKey,
  structureGenerationKey,
} from '@shared/cache/report-cache';

const BATCH_LIMIT = 100;
const TIMEOUT_MS = 3000;
type Status = { status: 'clean' | 'pending' | 'disabled' };

@Injectable()
export class StatementCacheInvalidationService {
  constructor(
    private readonly repository: StatementCacheInvalidationRepository,
    private readonly cache: CacheProvider,
  ) {}

  async execute(workspaceId: string): Promise<Status> {
    if (!this.cache.isEnabled) return { status: 'disabled' };
    const pending = await this.repository.findPending(workspaceId, BATCH_LIMIT);
    if (!pending.length) return { status: 'clean' };
    if (!(await this.invalidate(workspaceId))) {
      reportThrottled(
        'statement-import:cache',
        new StatementCacheInvalidationError(),
        { extra: { workspaceId } },
      );
      return { status: 'pending' };
    }
    await this.repository.acknowledge(workspaceId, pending);
    const remaining = await this.repository.findPending(workspaceId, 1);
    return { status: remaining.length ? 'pending' : 'clean' };
  }

  private async invalidate(workspaceId: string): Promise<boolean> {
    const keys = [
      ledgerGenerationKey(workspaceId),
      structureGenerationKey(workspaceId),
      categoryGenerationKey(workspaceId),
    ];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const attempts = Promise.allSettled(
        keys.map((key) => this.cache.incrementCounter(key, Date.now())),
      );
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TIMEOUT_MS);
      });
      const results = await Promise.race([attempts, timeout]);
      return (
        results !== null &&
        results.every(
          (result) => result.status === 'fulfilled' && result.value !== null,
        )
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
