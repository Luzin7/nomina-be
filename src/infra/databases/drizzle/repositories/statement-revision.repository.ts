import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { statementImportRevisions } from '@infra/databases/drizzle/schema';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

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
}
