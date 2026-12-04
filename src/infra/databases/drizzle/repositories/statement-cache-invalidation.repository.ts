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
        .select({ workspaceId: schema.accounts.workspaceId })
        .from(schema.statementImportBatches)
        .innerJoin(
          schema.accounts,
          eq(schema.accounts.id, schema.statementImportBatches.accountId),
        )
        .where(
          and(
            eq(schema.statementImportBatches.status, 'committed'),
            isNull(schema.statementImportBatches.cacheInvalidatedAt),
          ),
        )
        .groupBy(schema.accounts.workspaceId)
        .orderBy(
          sql`min(${schema.statementImportBatches.createdAt})`,
          asc(schema.accounts.workspaceId),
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
        .select({ id: schema.statementImportBatches.id })
        .from(schema.statementImportBatches)
        .innerJoin(
          schema.accounts,
          eq(schema.accounts.id, schema.statementImportBatches.accountId),
        )
        .where(
          and(
            eq(schema.accounts.workspaceId, workspaceId),
            eq(schema.statementImportBatches.status, 'committed'),
            isNull(schema.statementImportBatches.cacheInvalidatedAt),
          ),
        )
        .orderBy(
          asc(schema.statementImportBatches.createdAt),
          asc(schema.statementImportBatches.id),
        )
        .limit(boundedLimit),
    );
    return rows.map((row) => row.id);
  }

  async acknowledge(workspaceId: string, batchIds: string[]): Promise<void> {
    if (!batchIds.length) return;
    const accounts = this.drizzle.db
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(eq(schema.accounts.workspaceId, workspaceId));
    await this.drizzle.db
      .update(schema.statementImportBatches)
      .set({ cacheInvalidatedAt: sql`now()` })
      .where(
        and(
          inArray(schema.statementImportBatches.id, batchIds),
          inArray(schema.statementImportBatches.accountId, accounts),
          eq(schema.statementImportBatches.status, 'committed'),
          isNull(schema.statementImportBatches.cacheInvalidatedAt),
        ),
      );
  }
}
