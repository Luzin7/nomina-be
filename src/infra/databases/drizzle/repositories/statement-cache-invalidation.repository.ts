import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleStatementCacheInvalidationRepository extends StatementCacheInvalidationRepository {
  constructor(private readonly drizzle: DrizzleService) {
    super();
  }

  async findPendingWorkspaces(limit: number): Promise<string[]> {
    const boundedLimit = Number.isInteger(limit)
      ? Math.min(100, Math.max(1, limit))
      : 1;
    const rows = await this.drizzle.withStatementTimeout((db) =>
      db
        .select({ workspaceId: schema.statementCacheInvalidations.workspaceId })
        .from(schema.statementCacheInvalidations)
        .groupBy(schema.statementCacheInvalidations.workspaceId)
        .orderBy(
          sql`min(${schema.statementCacheInvalidations.createdAt})`,
          asc(schema.statementCacheInvalidations.workspaceId),
        )
        .limit(boundedLimit),
    );
    return rows.map((row) => row.workspaceId);
  }

  async findPending(workspaceId: string, limit: number): Promise<string[]> {
    const boundedLimit = Number.isInteger(limit)
      ? Math.min(100, Math.max(1, limit))
      : 1;
    const rows = await this.drizzle.withStatementTimeout((db) =>
      db
        .select({ id: schema.statementCacheInvalidations.id })
        .from(schema.statementCacheInvalidations)
        .where(eq(schema.statementCacheInvalidations.workspaceId, workspaceId))
        .orderBy(
          asc(schema.statementCacheInvalidations.createdAt),
          asc(schema.statementCacheInvalidations.id),
        )
        .limit(boundedLimit),
    );
    return rows.map((row) => row.id);
  }

  async acknowledge(workspaceId: string, batchIds: string[]): Promise<void> {
    if (!batchIds.length) return;
    await this.drizzle.db.transaction(async (tx) => {
      const acknowledged = await tx
        .delete(schema.statementCacheInvalidations)
        .where(
          and(
            eq(schema.statementCacheInvalidations.workspaceId, workspaceId),
            inArray(schema.statementCacheInvalidations.id, batchIds),
          ),
        )
        .returning({ id: schema.statementCacheInvalidations.id });
      if (!acknowledged.length) return;
      await tx
        .update(schema.statementImportBatches)
        .set({ cacheInvalidatedAt: sql`now()` })
        .where(
          and(
            inArray(
              schema.statementImportBatches.id,
              acknowledged.map((row) => row.id),
            ),
            inArray(schema.statementImportBatches.status, [
              'committed',
              'modified',
            ]),
            isNull(schema.statementImportBatches.cacheInvalidatedAt),
          ),
        );
    });
  }
}
