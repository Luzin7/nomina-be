import { TransactionStatus, TransactionType } from '@constants/enums';
import { type DrizzleTransaction } from '@infra/databases/drizzle/repositories/balance-movement';
import { statementRowAlerts } from '@modules/statement-import/recognition/statement-row-alerts';
import { type StatementCommitRequest } from '@modules/statement-import/repositories/statement-commit.repository';
import { normaliseMerchant } from '@shared/utils/normalise-merchant';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

type ImportedRow = {
  id: string;
  row: { description: string; amountCents: number; date: string };
  categoryId: string;
  categorySource: 'user_selected' | 'merchant_history' | 'pending';
  rowNumber: number;
  sourceKey: string;
  date: Date;
};

type InsertInput = {
  tx: DrizzleTransaction;
  request: Pick<
    StatementCommitRequest,
    'workspaceId' | 'accountId' | 'actorId'
  >;
  batchId: string;
  values: ImportedRow[];
};

const CHUNK_SIZE = 1000;

function encodeRows(values: ImportedRow[]): string {
  return JSON.stringify(
    values.map((entry) => ({
      id: entry.id,
      row_id: randomUUID(),
      category_id: entry.categoryId,
      title: entry.row.description,
      merchant_key: statementRowAlerts(entry.row).length
        ? null
        : normaliseMerchant(entry.row.description) || null,
      amount: Math.abs(entry.row.amountCents),
      transaction_date: entry.date.toISOString(),
      direction:
        entry.row.amountCents > 0
          ? TransactionType.INCOME
          : TransactionType.EXPENSE,
      row_number: entry.rowNumber,
      statement_date: entry.row.date,
      amount_cents: entry.row.amountCents,
      category_source: entry.categorySource,
      source_key: entry.sourceKey,
    })),
  );
}

export async function insertImportedStatementRows({
  tx,
  request,
  batchId,
  values,
}: InsertInput): Promise<void> {
  for (let index = 0; index < values.length; index += CHUNK_SIZE) {
    const payload = encodeRows(values.slice(index, index + CHUNK_SIZE));
    const updatedAt = new Date().toISOString();
    await tx.execute(sql`
      INSERT INTO transactions (id, workspace_id, account_id, category_id, title, merchant_key, amount, date, type, status, created_by, updated_at)
      SELECT x.id, ${request.workspaceId}, ${request.accountId}, x.category_id, x.title, x.merchant_key, x.amount, x.transaction_date, x.direction, ${TransactionStatus.COMPLETED}, ${request.actorId}, ${updatedAt}::timestamptz
      FROM jsonb_to_recordset(${payload}::jsonb) AS x(id text, category_id text, title text, merchant_key text, amount bigint, transaction_date timestamptz, direction text)
    `);
    await tx.execute(sql`
      INSERT INTO statement_import_rows (id, batch_id, account_id, row_number, date, amount_cents, description, category_source, source_key, transaction_id, status)
      SELECT x.row_id, ${batchId}, ${request.accountId}, x.row_number, x.statement_date, x.amount_cents, x.title, x.category_source, x.source_key, x.id, 'committed'
      FROM jsonb_to_recordset(${payload}::jsonb) AS x(id text, row_id text, row_number integer, statement_date date, amount_cents bigint, title text, category_source text, source_key text)
    `);
  }
}
