import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { CacheReadContext } from './cache-read-context';
import { StatementCacheReadGuardError } from './errors/StatementCacheReadGuardError';
import { reportThrottled } from '@shared/cache/report-throttle';

const CHECK_TIMEOUT_MS = 1200;
const MAX_CHECKS_IN_FLIGHT = 32;

@Injectable()
export class StatementCacheReadGuard {
  private readonly logger = new Logger(StatementCacheReadGuard.name);
  private checksInFlight = 0;

  constructor(
    private readonly drizzle: DrizzleService,
    @Optional() private readonly context?: CacheReadContext,
  ) {}

  async canReadCached(workspaceId: string): Promise<boolean> {
    if (this.context)
      return this.context.deduplicate(workspaceId, () =>
        this.boundedCheck(workspaceId),
      );
    return this.boundedCheck(workspaceId);
  }

  private async boundedCheck(workspaceId: string): Promise<boolean> {
    if (this.checksInFlight >= MAX_CHECKS_IN_FLIGHT) {
      this.report('saturated');
      return false;
    }
    this.checksInFlight++;
    const pending = this.query(workspaceId).finally(() => {
      this.checksInFlight--;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        this.report('timeout');
        resolve(false);
      }, CHECK_TIMEOUT_MS);
    });
    try {
      return await Promise.race([pending, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async query(workspaceId: string): Promise<boolean> {
    try {
      const pending = await this.drizzle.withStatementTimeout((db) =>
        db
          .select({ id: schema.statementCacheInvalidations.id })
          .from(schema.statementCacheInvalidations)
          .where(
            eq(schema.statementCacheInvalidations.workspaceId, workspaceId),
          )
          .limit(1),
      );
      return pending.length === 0;
    } catch (error) {
      this.logger.error(
        `cache=guard-error workspaceId=${workspaceId} errorClass=${error instanceof Error ? error.constructor.name : 'unknown'}`,
      );
      this.report('database');
      return false;
    }
  }

  private report(reason: string): void {
    try {
      reportThrottled(
        'statement-cache:read-guard',
        new StatementCacheReadGuardError(),
        { extra: { reason } },
      );
    } catch {
      this.logger.error(`cache=guard-alert-failed reason=${reason}`);
    }
  }
}
