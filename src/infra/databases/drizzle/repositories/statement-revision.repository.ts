import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import {
  statementImportRevisions,
  statementImportBatches,
} from '@infra/databases/drizzle/schema';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { Injectable } from '@nestjs/common';
import { and, count, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleStatementRevisionRepository extends StatementRevisionRepository {
  constructor(private readonly drizzle: DrizzleService) {
    super();
  }

  async find(workspaceId: string): Promise<string | null> {
    const rows = await this.drizzle.withStatementTimeout((db) =>
      db
        .select({ revision: statementImportRevisions.revision })
        .from(statementImportRevisions)
        .where(eq(statementImportRevisions.workspaceId, workspaceId))
        .limit(1),
    );
    return rows[0]?.revision ?? null;
  }

  async countModified(accountId: string, fileHash: string): Promise<number> {
    const rows = await this.drizzle.withStatementTimeout((db) =>
      db
        .select({ value: count() })
        .from(statementImportBatches)
        .where(
          and(
            eq(statementImportBatches.accountId, accountId),
            eq(statementImportBatches.fileHash, fileHash),
            eq(statementImportBatches.status, 'modified'),
          ),
        ),
    );
    return rows[0].value;
  }
}
