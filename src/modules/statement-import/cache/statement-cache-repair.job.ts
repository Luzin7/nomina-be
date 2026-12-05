import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { Injectable } from '@nestjs/common';
import { performance } from 'node:perf_hooks';

const MAX_WORKSPACES = 20;
const MAX_DURATION_MS = 10_000;
type Summary = { status: 'clean' | 'pending' | 'disabled'; processed: number };

@Injectable()
export class StatementCacheRepairJob {
  constructor(
    private readonly repository: StatementCacheInvalidationRepository,
    private readonly invalidation: StatementCacheInvalidationService,
  ) {}

  async execute(): Promise<Summary> {
    const start = performance.now();
    const workspaces =
      await this.repository.findPendingWorkspaces(MAX_WORKSPACES);
    if (!workspaces.length) return { status: 'clean', processed: 0 };
    let processed = 0;
    for (const workspaceId of workspaces) {
      if (performance.now() - start >= MAX_DURATION_MS)
        return { status: 'pending', processed };
      const result = await this.invalidation.execute(workspaceId);
      processed += 1;
      if (result.status === 'disabled')
        return { status: 'disabled', processed };
    }
    const remaining = await this.repository.findPendingWorkspaces(1);
    return { status: remaining.length ? 'pending' : 'clean', processed };
  }
}
