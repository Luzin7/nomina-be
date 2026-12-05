import {
  AccountType,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import {
  InvalidStatementCandidateError,
  StatementCandidateLimitError,
} from '@modules/statement-import/errors/statement-candidate.error';
import {
  StatementCandidateRepository,
  type CandidateRange,
  type StatementCandidate,
} from '@modules/statement-import/repositories/statement-candidate.repository';
import { Injectable } from '@nestjs/common';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { and, eq, gte, lt, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';

const MAX_CANDIDATES = 50_000;
const destinationAccount = alias(
  schema.accounts,
  'statement_destination_account',
);
type CandidateRow = Pick<
  typeof schema.transactions.$inferSelect,
  | 'id'
  | 'accountId'
  | 'destinationAccountId'
  | 'date'
  | 'amount'
  | 'type'
  | 'status'
  | 'title'
  | 'updatedAt'
  | 'categoryId'
> & { destinationType: string | null };

function candidateKind(row: CandidateRow): StatementCandidate['kind'] {
  if (row.categoryId === SYSTEM_CATEGORY.CREDIT_CARD_PAYMENT.id)
    return 'card_payment';
  if (row.type !== TransactionType.TRANSFER) return 'ordinary';
  if (!row.destinationAccountId || !row.destinationType)
    throw new InvalidStatementCandidateError();
  if (row.destinationType === AccountType.CREDIT_CARD) return 'card_payment';
  return 'own_transfer';
}

function signedAmount(row: CandidateRow, accountId: string): number {
  if (!Number.isSafeInteger(row.amount) || row.amount <= 0)
    throw new InvalidStatementCandidateError();
  if (row.type === TransactionType.INCOME && row.accountId === accountId)
    return row.amount;
  if (row.type === TransactionType.EXPENSE && row.accountId === accountId)
    return -row.amount;
  if (row.type === TransactionType.TRANSFER && row.accountId === accountId)
    return -row.amount;
  if (
    row.type === TransactionType.TRANSFER &&
    row.destinationAccountId === accountId
  )
    return row.amount;
  throw new InvalidStatementCandidateError();
}

@Injectable()
export class DrizzleStatementCandidateRepository extends StatementCandidateRepository {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly dateProvider: DateProvider,
  ) {
    super();
  }

  async findCandidates(range: CandidateRange): Promise<StatementCandidate[]> {
    const start = this.dateProvider.startOfDay(range.startDate, range.timezone);
    const end = this.dateProvider.add(
      this.dateProvider.startOfDay(range.endDate, range.timezone),
      1,
      'day',
      range.timezone,
    );
    const rows = await this.drizzle.withStatementTimeout((db) =>
      db
        .select({
          id: schema.transactions.id,
          accountId: schema.transactions.accountId,
          destinationAccountId: schema.transactions.destinationAccountId,
          date: schema.transactions.date,
          amount: schema.transactions.amount,
          type: schema.transactions.type,
          status: schema.transactions.status,
          title: schema.transactions.title,
          updatedAt: schema.transactions.updatedAt,
          categoryId: schema.transactions.categoryId,
          destinationType: destinationAccount.type,
        })
        .from(schema.transactions)
        .innerJoin(
          schema.accounts,
          and(
            eq(schema.accounts.id, range.accountId),
            eq(schema.accounts.workspaceId, range.workspaceId),
          ),
        )
        .leftJoin(
          destinationAccount,
          and(
            eq(destinationAccount.id, schema.transactions.destinationAccountId),
            eq(destinationAccount.workspaceId, range.workspaceId),
          ),
        )
        .where(
          and(
            eq(schema.transactions.workspaceId, range.workspaceId),
            or(
              eq(schema.transactions.accountId, range.accountId),
              eq(schema.transactions.destinationAccountId, range.accountId),
            ),
            gte(schema.transactions.date, start),
            lt(schema.transactions.date, end),
          ),
        )
        .limit(MAX_CANDIDATES + 1),
    );
    if (rows.length > MAX_CANDIDATES) throw new StatementCandidateLimitError();
    return rows.map((row) => this.toCandidate(row, range));
  }

  private toCandidate(
    row: CandidateRow,
    range: CandidateRange,
  ): StatementCandidate {
    if (
      row.status !== TransactionStatus.COMPLETED &&
      row.status !== TransactionStatus.PENDING
    )
      throw new InvalidStatementCandidateError();
    return {
      id: row.id,
      date: this.dateProvider.format(row.date, 'YYYY-MM-DD', range.timezone),
      amountCents: signedAmount(row, range.accountId),
      title: row.title,
      status: row.status,
      kind: candidateKind(row),
      updatedAt: row.updatedAt,
    };
  }
}
