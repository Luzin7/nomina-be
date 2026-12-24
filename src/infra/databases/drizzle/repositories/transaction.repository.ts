import { CategoryNotFoundError } from '@modules/category/errors';
import { BatchCreationAlreadyProcessedError } from '@modules/transaction/errors/BatchCreationAlreadyProcessedError';
import { BatchCategoryTypeMismatchError } from '@modules/transaction/errors/BatchCategoryTypeMismatchError';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import {
  CreditCardTransferNotAllowedError,
  TransactionAccountsChangedError,
  TransactionAlreadyCompletedError,
  TransactionAlreadyPendingError,
  TransactionNotFoundError,
  TransactionStatusChangedConcurrentlyError,
} from '@modules/transaction/errors';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import {
  applyBalanceMovement,
  applyBatchBalanceMovements,
  BatchBalanceMovementRow,
  DrizzleTransaction,
} from './balance-movement';
import { AnyAccount } from '@modules/account/entities/types';
import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import { AccountNotFoundError } from '@modules/account/errors';
import {
  AccountType,
  BalanceMovementCause,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { RecurringTransaction } from '@modules/transaction/entities/RecurringTransaction';
import {
  Transaction,
  TransactionBalanceEffect,
} from '@modules/transaction/entities/Transaction';
import {
  BalanceMovementContext,
  CreateBalanceMutation,
  DueCardTransactions,
  ListTransactionsParams,
  TransactionFilterParams,
  TransactionRepository,
  TransactionTotals,
  UpdateTransactionMutation,
  UpdateTransactionStatusParams,
} from '@modules/transaction/repositories/contracts/TransactionRepository';
import { TopExpensesByCategory } from '@modules/transaction/valueObjects/TopExpensesByCategory';
import { Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lte,
  ne,
  or,
  sql,
  sum,
} from 'drizzle-orm';
import { DomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';
import { AccountMapper } from '../mappers/account.mapper';
import { RecurringTransactionMapper } from '../mappers/recurring-transaction.mapper';
import { TransactionMapper } from '../mappers/transaction.mapper';
import { instantOf, localDayIn } from '@infra/databases/drizzle/sql-helpers';
import * as schema from '../schema';
import { ensureEntityId } from './ensure-entity-id';
import { InvoicePaymentAlreadyProcessedError } from '@modules/transaction/errors/InvoicePaymentAlreadyProcessedError';
import { RecurringCreationAlreadyProcessedError } from '@modules/transaction/errors/RecurringCreationAlreadyProcessedError';
import { TransactionCreationAlreadyProcessedError } from '@modules/transaction/errors/TransactionCreationAlreadyProcessedError';
import {
  installmentCountSql,
  installmentNumberSql,
} from './installment-position';

const compareIds = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const MAX_ACCOUNT_LOCK_ATTEMPTS = 3;

type TransactionScope = {
  transactionId: string;
  workspaceId?: string;
};

type LockedTransaction = {
  tx: DrizzleTransaction;
  current: Transaction;
  accounts: Map<string, AnyAccount>;
};

const transactionScope = ({ transactionId, workspaceId }: TransactionScope) =>
  and(
    eq(schema.transactions.id, transactionId),
    workspaceId === undefined
      ? undefined
      : eq(schema.transactions.workspaceId, workspaceId),
  );

type BalanceMovementEntry = {
  transactionId: string | null;
  cause: BalanceMovementCause;
  actorId: string;
};

@Injectable()
export class TransactionRepositoryImplementation implements TransactionRepository {
  constructor(private readonly drizzle: DrizzleService) {}

  async create(transaction: Transaction): Promise<void> {
    await this.drizzle.db
      .insert(schema.transactions)
      .values(TransactionMapper.toDatabase(transaction));
  }

  async findUniqueById(id: string): Promise<Transaction | null> {
    const [row] = await this.drizzle.db
      .select({
        transaction: schema.transactions,
        createdByName: schema.users.name,
      })
      .from(schema.transactions)
      .leftJoin(
        schema.users,
        eq(schema.users.id, schema.transactions.createdBy),
      )
      .where(eq(schema.transactions.id, id))
      .limit(1);

    if (!row) return null;

    return TransactionMapper.toDomain({
      ...row.transaction,
      createdByName: row.createdByName ?? null,
    });
  }

  async listTransactionsByWorkspaceId(
    params: ListTransactionsParams,
  ): Promise<{ transactions: Transaction[]; total: number }> {
    const whereConditions = this.buildFilterConditions(params);

    const [transactionsRaw, [{ totalCount }]] = await Promise.all([
      this.drizzle.db
        .select({
          transaction: schema.transactions,
          installmentNumber: installmentNumberSql(schema.workspaces.timezone),
          installmentCount: installmentCountSql(schema.workspaces.timezone),
          createdByName: schema.users.name,
        })
        .from(schema.transactions)
        .leftJoin(
          schema.recurringTransactions,
          eq(schema.recurringTransactions.id, schema.transactions.recurringId),
        )
        .innerJoin(
          schema.workspaces,
          eq(schema.workspaces.id, schema.transactions.workspaceId),
        )
        .leftJoin(
          schema.users,
          eq(schema.users.id, schema.transactions.createdBy),
        )
        .where(whereConditions)
        .limit(params.pageSize)
        .offset((params.page - 1) * params.pageSize)
        .orderBy(
          desc(schema.transactions.date),
          desc(schema.transactions.createdAt),
          desc(schema.transactions.id),
        ),

      this.drizzle.db
        .select({ totalCount: count() })
        .from(schema.transactions)
        .where(whereConditions),
    ]);

    return {
      transactions: transactionsRaw.map(
        ({ transaction, installmentNumber, installmentCount, createdByName }) =>
          TransactionMapper.toDomain({
            ...transaction,
            installmentNumber,
            installmentCount,
            createdByName: createdByName ?? null,
          }),
      ),
      total: totalCount,
    };
  }

  async sumTransactionsByWorkspaceId(
    params: TransactionFilterParams,
  ): Promise<TransactionTotals> {
    const sumOfType = (type: TransactionType) =>
      sql<number>`COALESCE(SUM(${schema.transactions.amount}) FILTER (WHERE ${schema.transactions.type} = ${type}), 0)`.mapWith(
        Number,
      );

    const [totals] = await this.drizzle.db
      .select({
        count: count(),
        incomeCents: sumOfType(TransactionType.INCOME),
        expenseCents: sumOfType(TransactionType.EXPENSE),
        transferCents: sumOfType(TransactionType.TRANSFER),
      })
      .from(schema.transactions)
      .where(this.buildFilterConditions(params));

    return totals;
  }

  private buildFilterConditions(params: TransactionFilterParams) {
    return and(
      eq(schema.transactions.workspaceId, params.workspaceId),
      params.startDate
        ? gte(schema.transactions.date, params.startDate)
        : undefined,
      params.endDate
        ? lte(schema.transactions.date, params.endDate)
        : undefined,
      params.type ? eq(schema.transactions.type, params.type) : undefined,
      params.categoryId
        ? this.categorySubtreeCondition(params.workspaceId, params.categoryId)
        : undefined,
      params.accountId
        ? or(
            eq(schema.transactions.accountId, params.accountId),
            eq(schema.transactions.destinationAccountId, params.accountId),
          )
        : undefined,
      params.title
        ? ilike(schema.transactions.title, `%${params.title}%`)
        : undefined,
      params.status ? eq(schema.transactions.status, params.status) : undefined,
    );
  }

  private categorySubtreeCondition(workspaceId: string, categoryId: string) {
    return sql`${schema.transactions.categoryId} IN (
      WITH RECURSIVE category_tree AS (
        SELECT ${schema.categories.id} AS id, 0 AS depth
        FROM ${schema.categories}
        WHERE ${schema.categories.id} = ${categoryId}
          AND (${schema.categories.workspaceId} = ${workspaceId} OR ${schema.categories.workspaceId} IS NULL)
        UNION ALL
        SELECT c.id, ct.depth + 1
        FROM ${schema.categories} c
        INNER JOIN category_tree ct ON c.parent_id = ct.id
        WHERE ct.depth < 10
          AND (c.workspace_id = ${workspaceId} OR c.workspace_id IS NULL)
      )
      SELECT id FROM category_tree
    )`;
  }

  async getTopExpensesByCategory(params: {
    workspaceId: string;
    startDate: Date;
    endDate: Date;
    pageSize: number;
    isCurrentMonth: boolean;
  }): Promise<{ expenses: TopExpensesByCategory[]; totalExpense: number }> {
    const { workspaceId, startDate, endDate, pageSize, isCurrentMonth } =
      params;

    const periodFilter = and(
      eq(schema.transactions.workspaceId, workspaceId),
      eq(schema.transactions.type, 'EXPENSE'),
      eq(schema.transactions.status, 'COMPLETED'),
      gte(schema.transactions.date, startDate),
      lte(schema.transactions.date, endDate),
    );

    const categoryJoin = isCurrentMonth
      ? and(
          eq(schema.categories.id, schema.transactions.categoryId),
          eq(schema.categories.isHidden, false),
        )
      : eq(schema.categories.id, schema.transactions.categoryId);

    const [results, [{ totalExpense }]] = await Promise.all([
      this.drizzle.db
        .select({
          categoryId: schema.transactions.categoryId,
          categoryName: schema.categories.name,
          totalAmount: sum(schema.transactions.amount).mapWith(Number),
        })
        .from(schema.transactions)
        .innerJoin(schema.categories, categoryJoin)
        .where(periodFilter)
        .groupBy(schema.transactions.categoryId, schema.categories.name)
        .orderBy(desc(sum(schema.transactions.amount)))
        .limit(pageSize),

      this.drizzle.db
        .select({
          totalExpense:
            sql<number>`COALESCE(SUM(${schema.transactions.amount}), 0)`.mapWith(
              Number,
            ),
        })
        .from(schema.transactions)
        .where(periodFilter),
    ]);

    return {
      expenses: results.map(
        (r) =>
          new TopExpensesByCategory({
            categoryId: r.categoryId,
            categoryName: r.categoryName,
            amount: r.totalAmount,
          }),
      ),
      totalExpense,
    };
  }

  async createBatchWithBalanceUpdate(params: {
    transactions: Transaction[];
    keyHash: string;
    workspaceId: string;
    actorId: string;
  }): Promise<Either<Error, string[]>> {
    try {
      const insertedIds = await this.drizzle.db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '3s'`);
        await tx.execute(sql`set local statement_timeout = '15s'`);
        const [key] = await tx
          .insert(schema.batchCreationKeys)
          .values({ keyHash: params.keyHash, workspaceId: params.workspaceId })
          .onConflictDoNothing()
          .returning({ keyHash: schema.batchCreationKeys.keyHash });
        if (!key) throw new BatchCreationAlreadyProcessedError();
        const accounts = await this.lockAccounts(
          tx,
          params.transactions.flatMap((item) => [
            item.accountId,
            item.destinationAccountId,
          ]),
        );
        this.validateBatchAccounts(
          params.transactions,
          accounts,
          params.workspaceId,
        );
        await this.validateBatchCategories(
          tx,
          params.transactions,
          params.workspaceId,
        );
        return this.persistBatchTransactions(tx, {
          transactions: params.transactions,
          accounts,
          actorId: params.actorId,
        });
      });
      return right(insertedIds);
    } catch (error) {
      if (error instanceof DomainError) return left(error);
      throw error;
    }
  }

  private validateBatchAccounts(
    transactions: Transaction[],
    accounts: Map<string, AnyAccount>,
    workspaceId: string,
  ): void {
    for (const item of transactions) {
      this.validateBatchItemAccounts(item, accounts, workspaceId);
    }
  }

  private validateBatchItemAccounts(
    item: Transaction,
    accounts: Map<string, AnyAccount>,
    workspaceId: string,
  ): void {
    const source = accounts.get(item.accountId);
    const destination = item.destinationAccountId
      ? accounts.get(item.destinationAccountId)
      : undefined;
    if (!source || (item.destinationAccountId && !destination))
      throw new AccountNotFoundError();
    if (source.workspaceId !== workspaceId)
      throw new UnauthorizedError('Conta inválida.');
    if (destination && destination.workspaceId !== workspaceId)
      throw new UnauthorizedError('Conta inválida.');
    if (
      item.type === TransactionType.TRANSFER &&
      destination?.type === AccountType.CREDIT_CARD
    )
      throw new CreditCardTransferNotAllowedError();
  }

  private async validateBatchCategories(
    tx: DrizzleTransaction,
    transactions: Transaction[],
    workspaceId: string,
  ): Promise<void> {
    const categoryIds = [
      ...new Set(
        transactions
          .filter((item) => item.type !== TransactionType.TRANSFER)
          .map((item) => item.categoryId),
      ),
    ];
    const categories = categoryIds.length
      ? await tx
          .select()
          .from(schema.categories)
          .where(inArray(schema.categories.id, categoryIds))
          .for('share')
      : [];
    const categoriesById = new Map(
      categories.map((category) => [category.id, category]),
    );
    for (const item of transactions) {
      this.validateBatchItemCategory(item, categoriesById, workspaceId);
    }
  }

  private validateBatchItemCategory(
    item: Transaction,
    categoriesById: Map<string, typeof schema.categories.$inferSelect>,
    workspaceId: string,
  ): void {
    if (
      item.type === TransactionType.TRANSFER &&
      item.categoryId === SYSTEM_CATEGORY.TRANSFER.id
    )
      return;
    const category = categoriesById.get(item.categoryId);
    if (!category) throw new CategoryNotFoundError();
    if (category.workspaceId !== workspaceId || category.isHidden)
      throw new UnauthorizedError('Categoria inválida.');
    if (category.type !== item.type) throw new BatchCategoryTypeMismatchError();
  }

  private async persistBatchTransactions(
    tx: DrizzleTransaction,
    params: {
      transactions: Transaction[];
      accounts: Map<string, AnyAccount>;
      actorId: string;
    },
  ): Promise<string[]> {
    const seen = new Set<string>();
    const unique = params.transactions.filter((item) => {
      ensureEntityId(item);
      if (!item.externalId) return true;
      const key = JSON.stringify([item.accountId, item.externalId]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const rows = await tx
      .insert(schema.transactions)
      .values(unique.map(TransactionMapper.toDatabase))
      .onConflictDoNothing({
        target: [
          schema.transactions.workspaceId,
          schema.transactions.accountId,
          schema.transactions.externalId,
        ],
        where: isNotNull(schema.transactions.externalId),
      })
      .returning({ id: schema.transactions.id });
    const ids = new Set(rows.map((row) => row.id));
    const inserted = unique.filter((item) => ids.has(item.id));
    if (!inserted.length) return [];
    const { netDeltas, movements } = this.collectBatchBalanceMovements(
      inserted,
      params.accounts,
      params.actorId,
    );
    if (movements.length) {
      const applied = await applyBatchBalanceMovements(tx, {
        netDeltas,
        movements,
      });
      if (!applied) throw new AccountNotFoundError('Conta não encontrada.');
    }
    return inserted.map((item) => item.id);
  }

  private collectBatchBalanceMovements(
    transactions: Transaction[],
    accounts: Map<string, AnyAccount>,
    actorId: string,
  ): {
    netDeltas: Map<string, bigint>;
    movements: BatchBalanceMovementRow[];
  } {
    const netDeltas = new Map<string, bigint>();
    const movements: BatchBalanceMovementRow[] = [];

    for (const item of transactions) {
      const transactionId = ensureEntityId(item);
      const deltas = this.applyBalanceEffects(accounts, item.balanceEffects());
      const ordered = [...deltas.entries()]
        .filter(([, delta]) => delta !== 0n)
        .sort(([leftId], [rightId]) => compareIds(leftId, rightId));

      for (const [accountId, delta] of ordered) {
        const account = accounts.get(accountId);
        if (!account) throw new AccountNotFoundError('Conta não encontrada.');
        netDeltas.set(accountId, (netDeltas.get(accountId) ?? 0n) + delta);
        movements.push({
          workspaceId: account.workspaceId,
          accountId,
          transactionId,
          cause: BalanceMovementCause.TRANSACTION_CREATED,
          delta: Number(delta),
          balanceAfter: Number(account.balance),
          actorId,
        });
      }
    }

    return { netDeltas, movements };
  }

  async createWithBalanceUpdate(
    transaction: Transaction,
    applyEffects: CreateBalanceMutation,
    context: BalanceMovementContext,
  ): Promise<Either<Error, void>> {
    try {
      await this.drizzle.db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '3s'`);
        await tx.execute(sql`set local statement_timeout = '15s'`);

        if (context.transactionCreationKeyHash) {
          const [key] = await tx
            .insert(schema.transactionCreationKeys)
            .values({
              keyHash: context.transactionCreationKeyHash,
              workspaceId: transaction.workspaceId,
            })
            .onConflictDoNothing()
            .returning({ keyHash: schema.transactionCreationKeys.keyHash });
          if (!key) throw new TransactionCreationAlreadyProcessedError();
        }

        const accounts = await this.lockAccounts(tx, [
          transaction.accountId,
          transaction.destinationAccountId,
        ]);

        if (context.invoicePaymentKeyHash) {
          const [key] = await tx
            .insert(schema.invoicePaymentKeys)
            .values({
              keyHash: context.invoicePaymentKeyHash,
              workspaceId: transaction.workspaceId,
            })
            .onConflictDoNothing()
            .returning({ keyHash: schema.invoicePaymentKeys.keyHash });
          if (!key) throw new InvoicePaymentAlreadyProcessedError();
        }

        const validate = context.validate;
        if (validate) {
          const validation = await this.drizzle.runWithin(tx, () =>
            validate(accounts),
          );
          if (validation.isLeft()) throw validation.value;
        }

        await this.persistWithBalanceUpdate(
          tx,
          accounts,
          transaction,
          applyEffects,
          context,
        );

        const afterPersist = context.afterPersist;
        if (afterPersist) {
          const transactionId = ensureEntityId(transaction);
          await this.drizzle.runWithin(tx, () => afterPersist(transactionId));
        }
      });

      return right(undefined);
    } catch (error) {
      if (error instanceof DomainError) return left(error);
      throw error;
    }
  }

  async createInstallmentPlan(
    plan: { recurring: RecurringTransaction; firstInstallment: Transaction },
    context: BalanceMovementContext,
  ): Promise<Either<Error, void>> {
    const { recurring, firstInstallment } = plan;

    try {
      await this.drizzle.db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '3s'`);
        await tx.execute(sql`set local statement_timeout = '15s'`);

        if (context.recurringCreationKeyHash) {
          const [key] = await tx
            .insert(schema.recurringCreationKeys)
            .values({
              keyHash: context.recurringCreationKeyHash,
              workspaceId: recurring.workspaceId,
            })
            .onConflictDoNothing()
            .returning({ keyHash: schema.recurringCreationKeys.keyHash });
          if (!key) throw new RecurringCreationAlreadyProcessedError();
        }

        const accounts = await this.lockAccounts(tx, [
          firstInstallment.accountId,
          firstInstallment.destinationAccountId,
        ]);

        await tx
          .insert(schema.recurringTransactions)
          .values(RecurringTransactionMapper.toDatabase(recurring));

        await this.persistWithBalanceUpdate(
          tx,
          accounts,
          firstInstallment,
          (lockedAccounts) =>
            right(
              this.applyBalanceEffects(
                lockedAccounts,
                firstInstallment.balanceEffects(),
              ),
            ),
          context,
        );
      });

      return right(undefined);
    } catch (error) {
      if (error instanceof DomainError) return left(error);
      throw error;
    }
  }

  private async persistWithBalanceUpdate(
    tx: DrizzleTransaction,
    accounts: Map<string, AnyAccount>,
    transaction: Transaction,
    applyEffects: CreateBalanceMutation,
    context: BalanceMovementContext,
  ): Promise<void> {
    const applied = applyEffects(accounts);
    if (applied.isLeft()) throw applied.value;

    const transactionId = ensureEntityId(transaction);

    await tx
      .insert(schema.transactions)
      .values(TransactionMapper.toDatabase(transaction));

    await this.writeBalanceDeltas(tx, applied.value, {
      transactionId,
      cause: context.cause ?? BalanceMovementCause.TRANSACTION_CREATED,
      actorId: context.actorId,
    });
  }

  updateWithBalanceEffect(
    transactionId: string,
    mutate: UpdateTransactionMutation,
    context: BalanceMovementContext,
  ): Promise<Either<Error, Transaction>> {
    const targets = new Set<string>();
    return this.withLockedTransaction(
      { transactionId },
      async ({ tx, current, accounts }) => {
        const reversed = current.revertedBalanceEffects();
        const mutated = mutate(current);
        if (mutated.isLeft()) throw mutated.value;
        const next = mutated.value;
        targets.clear();
        targets.add(next.accountId);
        if (next.destinationAccountId) targets.add(next.destinationAccountId);
        if ([...targets].some((id) => accounts.get(id) === undefined)) {
          throw new TransactionAccountsChangedError();
        }

        const deltas = this.applyBalanceEffects(accounts, [
          ...reversed,
          ...next.balanceEffects(),
        ]);
        await this.writeBalanceDeltas(tx, deltas, {
          transactionId: next.id,
          cause: context.cause ?? BalanceMovementCause.TRANSACTION_UPDATED,
          actorId: context.actorId,
        });
        await tx
          .update(schema.transactions)
          .set(TransactionMapper.toDatabase(next))
          .where(eq(schema.transactions.id, next.id));

        return next;
      },
      targets,
    );
  }

  deleteWithBalanceEffect(
    transactionId: string,
    context: BalanceMovementContext,
  ): Promise<Either<Error, boolean>> {
    return this.withLockedTransaction(
      { transactionId },
      async ({ tx, current, accounts }) => {
        const deltas = this.applyBalanceEffects(
          accounts,
          current.revertedBalanceEffects(),
        );
        const rows = await tx
          .delete(schema.transactions)
          .where(eq(schema.transactions.id, current.id))
          .returning({ id: schema.transactions.id });
        if (rows.length === 0) return false;

        await this.writeBalanceDeltas(tx, deltas, {
          transactionId: current.id,
          cause: context.cause ?? BalanceMovementCause.TRANSACTION_DELETED,
          actorId: context.actorId,
        });
        return true;
      },
    );
  }

  updateStatusWithBalanceEffect(
    params: UpdateTransactionStatusParams,
    context: BalanceMovementContext,
  ): Promise<Either<Error, Transaction>> {
    return this.withLockedTransaction(
      params,
      async ({ tx, accounts, current }) => {
        const [row] = await tx
          .update(schema.transactions)
          .set({ status: params.status })
          .where(
            and(
              transactionScope(params),
              ne(schema.transactions.status, params.status),
            ),
          )
          .returning();

        if (row === undefined) {
          throw await this.resolveStatusTransitionConflict(tx, params);
        }
        const updated = TransactionMapper.toDomain(row);
        const deltas = this.applyBalanceEffects(
          accounts,
          updated.balanceEffectsFrom(current.status),
          { scheduledSettlement: params.scheduledSettlement },
        );

        await this.writeBalanceDeltas(tx, deltas, {
          transactionId: updated.id,
          cause: context.cause ?? BalanceMovementCause.STATUS_CHANGED,
          actorId: context.actorId,
        });

        return updated;
      },
    );
  }

  private async withLockedTransaction<Result>(
    scope: TransactionScope,
    work: (locked: LockedTransaction) => Promise<Result>,
    targets: ReadonlySet<string> = new Set<string>(),
  ): Promise<Either<Error, Result>> {
    for (let attempt = 0; attempt < MAX_ACCOUNT_LOCK_ATTEMPTS; attempt++) {
      try {
        const result = await this.drizzle.db.transaction(async (tx) => {
          const locked = await this.lockForBalanceChange(tx, scope, targets);
          return work(locked);
        });
        return right(result);
      } catch (error) {
        if (error instanceof TransactionAccountsChangedError) continue;
        if (error instanceof DomainError) return left(error);
        throw error;
      }
    }
    return left(new TransactionAccountsChangedError());
  }

  private async lockForBalanceChange(
    tx: DrizzleTransaction,
    scope: TransactionScope,
    targets: ReadonlySet<string>,
  ): Promise<LockedTransaction> {
    await tx.execute(sql`set local lock_timeout = '3s'`);
    await tx.execute(sql`set local statement_timeout = '15s'`);
    const [snapshot] = await tx
      .select({
        accountId: schema.transactions.accountId,
        destinationAccountId: schema.transactions.destinationAccountId,
      })
      .from(schema.transactions)
      .where(transactionScope(scope))
      .limit(1);
    if (snapshot === undefined) throw new TransactionNotFoundError();

    const ids = new Set([snapshot.accountId, ...targets]);
    if (snapshot.destinationAccountId) ids.add(snapshot.destinationAccountId);
    const accounts = await this.lockAccounts(tx, [...ids]);
    const current = await this.lockTransaction(tx, scope);
    if (current === null) throw new TransactionNotFoundError();
    if (
      current.accountId === snapshot.accountId &&
      current.destinationAccountId === snapshot.destinationAccountId
    ) {
      if (accounts.size < ids.size) throw new AccountNotFoundError();
      return { tx, current, accounts };
    }
    throw new TransactionAccountsChangedError();
  }

  /**
   * Zero linhas no UPDATE condicional: ou a transação não existe no workspace,
   * ou já está no status pedido, ou outra requisição mudou o status antes.
   */
  private async resolveStatusTransitionConflict(
    tx: DrizzleTransaction,
    params: UpdateTransactionStatusParams,
  ): Promise<Error> {
    const [current] = await tx
      .select({ status: schema.transactions.status })
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.id, params.transactionId),
          eq(schema.transactions.workspaceId, params.workspaceId),
        ),
      )
      .limit(1);

    if (!current) return new TransactionNotFoundError();
    if (current.status === params.status) {
      return params.status === TransactionStatus.COMPLETED
        ? new TransactionAlreadyCompletedError()
        : new TransactionAlreadyPendingError();
    }

    return new TransactionStatusChangedConcurrentlyError();
  }

  private async lockTransaction(
    tx: DrizzleTransaction,
    scope: TransactionScope,
  ): Promise<Transaction | null> {
    const [row] = await tx
      .select()
      .from(schema.transactions)
      .where(transactionScope(scope))
      .limit(1)
      .for('update');

    return row ? TransactionMapper.toDomain(row) : null;
  }

  private async lockAccounts(
    tx: DrizzleTransaction,
    accountIds: (string | null)[],
  ): Promise<Map<string, AnyAccount>> {
    const ids = [
      ...new Set(accountIds.filter((id): id is string => !!id)),
    ].sort(compareIds);

    if (ids.length === 0) return new Map();

    const rows = await tx
      .select()
      .from(schema.accounts)
      .where(inArray(schema.accounts.id, ids))
      .orderBy(schema.accounts.id)
      .for('update');

    return new Map(rows.map((row) => [row.id, AccountMapper.toDomain(row)]));
  }

  /**
   * Aplica os efeitos nas contas travadas e devolve a variação de saldo de cada
   * uma. Quem diz de quanto o saldo muda é a conta; aqui só comparamos com o
   * valor travado antes dos efeitos.
   */
  private applyBalanceEffects(
    accounts: Map<string, AnyAccount>,
    effects: TransactionBalanceEffect[],
    options: { scheduledSettlement?: boolean } = {},
  ): Map<string, bigint> {
    const initialBalances = new Map<string, bigint>();

    for (const effect of effects) {
      const account = accounts.get(effect.accountId);
      if (!account) {
        throw new AccountNotFoundError('Conta não encontrada.');
      }

      if (!initialBalances.has(account.id)) {
        initialBalances.set(account.id, account.balance);
      }

      const applied = options.scheduledSettlement
        ? this.applyScheduledEffect(account, effect)
        : this.applyEffect(account, effect);
      if (applied.isLeft()) throw applied.value;
    }

    const deltas = new Map<string, bigint>();
    for (const [accountId, initialBalance] of initialBalances) {
      const account = accounts.get(accountId);
      if (!account) continue;
      deltas.set(accountId, account.balance - initialBalance);
    }

    return deltas;
  }

  private applyEffect(
    account: AnyAccount,
    effect: TransactionBalanceEffect,
  ): Either<Error, void> {
    return effect.kind === 'expense'
      ? account.applyExpenseEffect(effect.amount)
      : account.applyIncomeEffect(effect.amount);
  }

  private applyScheduledEffect(
    account: AnyAccount,
    effect: TransactionBalanceEffect,
  ): Either<Error, void> {
    if (!(account instanceof CreditCard)) {
      return this.applyEffect(account, effect);
    }

    return effect.kind === 'expense'
      ? account.settleScheduledCharge(effect.amount)
      : account.settleScheduledCredit(effect.amount);
  }

  private async writeBalanceDeltas(
    tx: DrizzleTransaction,
    deltas: Map<string, bigint>,
    movement: BalanceMovementEntry,
  ): Promise<void> {
    const ordered = [...deltas.entries()]
      .filter(([, delta]) => delta !== 0n)
      .sort(([leftId], [rightId]) => compareIds(leftId, rightId));

    for (const [accountId, delta] of ordered) {
      const applied = await applyBalanceMovement(tx, {
        accountId,
        delta,
        cause: movement.cause,
        transactionId: movement.transactionId,
        actorId: movement.actorId,
      });

      if (!applied) throw new AccountNotFoundError('Conta não encontrada.');
    }
  }

  async findDueCardTransactions(
    now: Date,
    limit: number,
  ): Promise<DueCardTransactions> {
    const due = this.dueCardTransactionsFilter(now);

    const rows = await this.drizzle.db
      .select({
        transaction: schema.transactions,
        timezone: schema.workspaces.timezone,
      })
      .from(schema.transactions)
      .innerJoin(
        schema.accounts,
        eq(schema.accounts.id, schema.transactions.accountId),
      )
      .innerJoin(
        schema.workspaces,
        eq(schema.workspaces.id, schema.transactions.workspaceId),
      )
      .where(due)
      .orderBy(schema.transactions.date, schema.transactions.id)
      .limit(limit);

    const [totals] = await this.drizzle.db
      .select({ totalDue: count() })
      .from(schema.transactions)
      .innerJoin(
        schema.accounts,
        eq(schema.accounts.id, schema.transactions.accountId),
      )
      .innerJoin(
        schema.workspaces,
        eq(schema.workspaces.id, schema.transactions.workspaceId),
      )
      .where(due);

    const timezonesByWorkspace = new Map<string, string>();
    for (const row of rows) {
      timezonesByWorkspace.set(row.transaction.workspaceId, row.timezone);
    }

    return {
      transactions: rows.map(({ transaction }) =>
        TransactionMapper.toDomain(transaction),
      ),
      totalDue: totals.totalDue,
      timezonesByWorkspace,
    };
  }

  private dueCardTransactionsFilter(now: Date) {
    const transactionDay = localDayIn(
      instantOf(schema.transactions.date),
      schema.workspaces.timezone,
    );
    const today = localDayIn(
      sql`${now.toISOString()}::timestamptz`,
      schema.workspaces.timezone,
    );

    return and(
      eq(schema.transactions.status, TransactionStatus.PENDING),
      or(
        isNotNull(schema.transactions.recurringId),
        isNotNull(schema.transactions.installmentGroupId),
      ),
      inArray(schema.transactions.type, [
        TransactionType.EXPENSE,
        TransactionType.INCOME,
      ]),
      eq(schema.accounts.type, AccountType.CREDIT_CARD),
      sql`${transactionDay} <= ${today}`,
    );
  }
}
