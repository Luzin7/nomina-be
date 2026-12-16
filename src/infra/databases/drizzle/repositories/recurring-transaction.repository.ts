import { RecurringKind, TransactionStatus } from '@constants/enums';
import { MIN_INSTALLMENTS_FOR_PLAN } from '@constants/recurring';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { RecurringTransaction } from '@modules/transaction/entities/RecurringTransaction';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { RecurringCreationAlreadyProcessedError } from '@modules/transaction/errors/RecurringCreationAlreadyProcessedError';
import {
  CreateGeneratedTransactionsResult,
  CreateRecurringOptions,
  DeleteRecurringTransactionQuery,
  FindManyRecurringByWorkspaceQuery,
  FindSummaryRulesQuery,
  RecurringRuleSchedule,
  RecurringSummaryRule,
  RecurringTransactionRepository,
} from '@modules/transaction/repositories/contracts/RecurringTransactionRepository';
import { Injectable, Logger } from '@nestjs/common';
import {
  SQL,
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { RecurringTransactionMapper } from '../mappers/recurring-transaction.mapper';
import { TransactionMapper } from '../mappers/transaction.mapper';
import * as schema from '../schema';
import { lockRecurringRule, tryLockRecurringRule } from '../advisory-locks';
import { instantOf, localDayIn } from '../sql-helpers';
import { installmentPlanExhaustedAt } from './installment-position';

const RECURRING_TYPES = ['INCOME', 'EXPENSE'];

@Injectable()
export class RecurringTransactionRepositoryImplementation implements RecurringTransactionRepository {
  private readonly logger = new Logger(
    RecurringTransactionRepositoryImplementation.name,
  );

  constructor(private readonly drizzle: DrizzleService) {}

  async create(
    recurringTransaction: RecurringTransaction,
    options?: CreateRecurringOptions,
  ): Promise<RecurringTransaction> {
    if (!options?.recurringCreationKeyHash) {
      const [created] = await this.drizzle.db
        .insert(schema.recurringTransactions)
        .values(RecurringTransactionMapper.toDatabase(recurringTransaction))
        .returning();

      return RecurringTransactionMapper.toDomain(created);
    }

    const keyHash = options.recurringCreationKeyHash;
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '3s'`);
      await tx.execute(sql`set local statement_timeout = '15s'`);

      const [key] = await tx
        .insert(schema.recurringCreationKeys)
        .values({
          keyHash,
          workspaceId: recurringTransaction.workspaceId,
        })
        .onConflictDoNothing()
        .returning({ keyHash: schema.recurringCreationKeys.keyHash });
      if (!key) throw new RecurringCreationAlreadyProcessedError();

      const [created] = await tx
        .insert(schema.recurringTransactions)
        .values(RecurringTransactionMapper.toDatabase(recurringTransaction))
        .returning();

      return RecurringTransactionMapper.toDomain(created);
    });
  }

  async update(
    recurringTransaction: RecurringTransaction,
  ): Promise<RecurringTransaction> {
    const [updated] = await this.drizzle.db
      .update(schema.recurringTransactions)
      .set(RecurringTransactionMapper.toDatabase(recurringTransaction))
      .where(eq(schema.recurringTransactions.id, recurringTransaction.id))
      .returning();

    return RecurringTransactionMapper.toDomain(updated);
  }

  async deleteWithFuturePendingOccurrences(
    id: string,
    { workspaceId, timezone, todayStart }: DeleteRecurringTransactionQuery,
  ): Promise<void> {
    await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '3s'`);
      await tx.execute(sql`set local statement_timeout = '15s'`);
      await lockRecurringRule(tx, id);

      await tx
        .delete(schema.transactions)
        .where(
          this.futurePendingOccurrenceCondition(
            id,
            workspaceId,
            timezone,
            todayStart,
          ),
        );

      await tx
        .update(schema.transactions)
        .set({ recurringId: null, recurringDetachedAt: sql`now()` })
        .where(
          and(
            eq(schema.transactions.workspaceId, workspaceId),
            eq(schema.transactions.recurringId, id),
          ),
        );

      await tx
        .delete(schema.recurringTransactions)
        .where(
          and(
            eq(schema.recurringTransactions.workspaceId, workspaceId),
            eq(schema.recurringTransactions.id, id),
          ),
        );
    });
  }

  private futurePendingOccurrenceCondition(
    recurringId: string,
    workspaceId: string,
    timezone: string,
    todayStart: Date,
  ): SQL | undefined {
    const accountTimezone = sql`${timezone}::text`;
    const occurrenceDay = localDayIn(
      sql`${schema.transactions.date}`,
      accountTimezone,
    );
    const today = localDayIn(
      sql`${todayStart.toISOString()}::timestamptz`,
      accountTimezone,
    );

    return and(
      eq(schema.transactions.workspaceId, workspaceId),
      eq(schema.transactions.recurringId, recurringId),
      eq(schema.transactions.status, TransactionStatus.PENDING),
      gt(occurrenceDay, today),
    );
  }

  async findById(id: string): Promise<RecurringTransaction | null> {
    const [recurring] = await this.drizzle.db
      .select()
      .from(schema.recurringTransactions)
      .where(eq(schema.recurringTransactions.id, id))
      .limit(1);

    if (!recurring) return null;
    return RecurringTransactionMapper.toDomain(recurring);
  }

  async findManyByWorkspaceId({
    workspaceId,
    page,
    pageSize,
    isActive,
    kind,
  }: FindManyRecurringByWorkspaceQuery): Promise<{
    recurrings: RecurringTransaction[];
    total: number;
  }> {
    const offset = (page - 1) * pageSize;

    const baseConditions = and(
      eq(schema.recurringTransactions.workspaceId, workspaceId),
      isActive === true
        ? eq(schema.recurringTransactions.active, isActive)
        : undefined,
      this.kindCondition(kind),
    );

    const [recurrings, [{ totalCount }]] = await Promise.all([
      this.drizzle.db
        .select()
        .from(schema.recurringTransactions)
        .where(baseConditions)
        .limit(pageSize)
        .offset(offset),

      this.drizzle.db
        .select({ totalCount: count() })
        .from(schema.recurringTransactions)
        .where(baseConditions),
    ]);

    return {
      recurrings: recurrings.map(RecurringTransactionMapper.toDomain),
      total: totalCount,
    };
  }

  private kindCondition(kind?: RecurringKind): SQL | undefined {
    const installmentCount = schema.recurringTransactions.installmentCount;
    if (kind === RecurringKind.INSTALLMENT) {
      return and(
        isNotNull(installmentCount),
        gte(installmentCount, MIN_INSTALLMENTS_FOR_PLAN),
      );
    }
    if (kind === RecurringKind.RECURRING) {
      return or(
        isNull(installmentCount),
        lt(installmentCount, MIN_INSTALLMENTS_FOR_PLAN),
      );
    }

    return undefined;
  }

  async findNeedingGenerationByWorkspaceId(
    workspaceId: string,
    referenceDate: Date,
  ): Promise<RecurringRuleSchedule[]> {
    const recurrings = await this.drizzle.db
      .select({
        recurring: schema.recurringTransactions,
        timezone: schema.workspaces.timezone,
      })
      .from(schema.recurringTransactions)
      .innerJoin(
        schema.workspaces,
        eq(schema.workspaces.id, schema.recurringTransactions.workspaceId),
      )
      .where(
        and(
          eq(schema.recurringTransactions.workspaceId, workspaceId),
          eq(schema.recurringTransactions.active, true),
          lte(schema.recurringTransactions.startDate, referenceDate),
          or(
            isNull(schema.recurringTransactions.lastGenerated),
            lt(schema.recurringTransactions.lastGenerated, referenceDate),
          ),
        ),
      );

    return recurrings.map(({ recurring, timezone }) => ({
      recurring: RecurringTransactionMapper.toDomain(recurring),
      timezone,
    }));
  }

  async listNeedingGeneration(
    referenceDate: Date,
    limit: number,
    afterId: string | null,
  ): Promise<RecurringRuleSchedule[]> {
    const recurrings = await this.drizzle.db
      .select({
        recurring: schema.recurringTransactions,
        timezone: schema.workspaces.timezone,
      })
      .from(schema.recurringTransactions)
      .innerJoin(
        schema.workspaces,
        eq(schema.workspaces.id, schema.recurringTransactions.workspaceId),
      )
      .where(
        and(
          eq(schema.recurringTransactions.active, true),
          lte(schema.recurringTransactions.startDate, referenceDate),
          or(
            isNull(schema.recurringTransactions.lastGenerated),
            lt(schema.recurringTransactions.lastGenerated, referenceDate),
          ),
          afterId !== null
            ? gt(schema.recurringTransactions.id, afterId)
            : undefined,
        ),
      )
      .orderBy(asc(schema.recurringTransactions.id))
      .limit(limit);

    return recurrings.map(({ recurring, timezone }) => ({
      recurring: RecurringTransactionMapper.toDomain(recurring),
      timezone,
    }));
  }

  async createGeneratedTransactions(
    transactions: Transaction[],
    updatedRecurring: RecurringTransaction,
  ): Promise<CreateGeneratedTransactionsResult> {
    return this.drizzle.db.transaction(async (tx) => {
      if (!(await tryLockRecurringRule(tx, updatedRecurring.id))) {
        return { outcome: 'skipped-rule-locked' };
      }

      let insertedCount = 0;

      if (transactions.length > 0) {
        const inserted = await tx
          .insert(schema.transactions)
          .values(transactions.map(TransactionMapper.toDatabase))
          .onConflictDoNothing({
            target: [schema.transactions.recurringId, schema.transactions.date],
          })
          .returning({ id: schema.transactions.id });

        insertedCount = inserted.length;

        const skippedCount = transactions.length - insertedCount;

        if (skippedCount > 0) {
          this.logger.warn(
            `Job: ${skippedCount} transação(ões) já existiam para a recorrência ${updatedRecurring.id}; geração ignorada.`,
          );
        }
      }

      await tx
        .update(schema.recurringTransactions)
        .set({
          lastGenerated: updatedRecurring.lastGenerated,
          active: updatedRecurring.active,
        })
        .where(eq(schema.recurringTransactions.id, updatedRecurring.id));

      return { outcome: 'written', createdCount: insertedCount };
    });
  }

  async findSummaryRules({
    workspaceId,
    now,
  }: FindSummaryRulesQuery): Promise<RecurringSummaryRule[]> {
    const rule = schema.recurringTransactions;
    const workspaceTimezone = schema.workspaces.timezone;
    const nowInstant = sql`${now.toISOString()}::timestamptz`;
    const today = localDayIn(nowInstant, workspaceTimezone);

    const rows = await this.drizzle.db
      .select({
        id: rule.id,
        title: rule.title,
        type: rule.type,
        amount: rule.amount,
        frequency: rule.frequency,
        interval: rule.interval,
        installmentCount: rule.installmentCount,
        startDate: rule.startDate,
        endDate: rule.endDate,
        active: rule.active,
        timezone: workspaceTimezone,
        exhausted: sql<boolean>`(
          (${rule.endDate} IS NOT NULL AND ${localDayIn(instantOf(rule.endDate), workspaceTimezone)} < ${today})
          OR (
            ${rule.endDate} IS NULL
            AND ${rule.installmentCount} IS NOT NULL
            AND ${installmentPlanExhaustedAt(nowInstant, workspaceTimezone)}
          )
        )`,
      })
      .from(rule)
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, rule.workspaceId))
      .where(
        and(
          eq(rule.workspaceId, workspaceId),
          inArray(rule.type, RECURRING_TYPES),
        ),
      );

    return rows.map((row) => ({
      ...row,
      type: row.type as RecurringSummaryRule['type'],
      frequency: row.frequency as RecurringSummaryRule['frequency'],
    }));
  }

  async findCompletedRecurringExpense(
    workspaceId: string,
    start: Date,
    end: Date,
  ): Promise<number> {
    const [row] = await this.drizzle.db
      .select({
        total:
          sql<number>`COALESCE(SUM(${schema.transactions.amount}), 0)`.mapWith(
            Number,
          ),
      })
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.workspaceId, workspaceId),
          eq(schema.transactions.status, 'COMPLETED'),
          eq(schema.transactions.type, 'EXPENSE'),
          isNotNull(schema.transactions.recurringId),
          gte(schema.transactions.date, start),
          lte(schema.transactions.date, end),
        ),
      );

    return row?.total ?? 0;
  }
}
