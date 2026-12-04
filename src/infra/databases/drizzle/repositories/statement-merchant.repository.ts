import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { UNCLASSIFIED_CATEGORIES } from '@modules/statement-import/commit/unclassified-categories';
import { StatementMerchantLookupError } from '@modules/statement-import/errors/statement-merchant-lookup.error';
import { MerchantLookupKey } from '@modules/statement-import/recognition/merchant-lookup';
import {
  MerchantCategory,
  StatementMerchantRepository,
} from '@modules/statement-import/repositories/statement-merchant.repository';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { normaliseMerchant } from '@shared/utils/normalise-merchant';

@Injectable()
export class DrizzleStatementMerchantRepository extends StatementMerchantRepository {
  constructor(private readonly drizzle: DrizzleService) {
    super();
  }

  async findLatest(input: {
    workspaceId: string;
    keys: readonly MerchantLookupKey[];
  }): Promise<MerchantCategory[]> {
    if (!input.keys.length) return [];
    try {
      const rows = await this.drizzle.withStatementTimeout((db) =>
        db.execute<MerchantCategory & { title: string }>(sql`
      SELECT DISTINCT ON (t.merchant_key, t.type)
        t.merchant_key AS "merchantKey", t.type, t.category_id AS "categoryId", t.title
      FROM transactions t
      JOIN jsonb_to_recordset(${JSON.stringify(input.keys)}::jsonb) AS requested("merchantKey" text, type text)
        ON t.merchant_key = requested."merchantKey" AND t.type = requested.type
      JOIN categories c ON c.id = t.category_id
      WHERE t.workspace_id = ${input.workspaceId}
          AND t.status = 'COMPLETED'
          AND c.workspace_id = ${input.workspaceId}
          AND c.type = t.type
          AND c.is_system_category = false
          AND c.is_hidden = false
          AND c.id NOT IN (${UNCLASSIFIED_CATEGORIES.expense.id}, ${UNCLASSIFIED_CATEGORIES.income.id})
      ORDER BY t.merchant_key, t.type, t.date DESC, t.created_at DESC, t.id DESC
    `),
      );
      return rows
        .filter((row) => normaliseMerchant(row.title) === row.merchantKey)
        .map(({ merchantKey, type, categoryId }) => ({
          merchantKey,
          type,
          categoryId,
        }));
    } catch {
      throw new StatementMerchantLookupError();
    }
  }
}
