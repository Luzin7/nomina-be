import {
  AccountType,
  BalanceMovementCause,
  RecurrenceFrequency,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { CheckingAccount } from '@modules/account/entities/CheckingAccount';
import { AnyAccount } from '@modules/account/entities/types';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { RecurringTransaction } from '@modules/transaction/entities/RecurringTransaction';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { RecurringCreationAlreadyProcessedError } from '@modules/transaction/errors/RecurringCreationAlreadyProcessedError';
import { TransactionCreationAlreadyProcessedError } from '@modules/transaction/errors/TransactionCreationAlreadyProcessedError';
import { right } from '@shared/core/errors/Either';
import { TransactionRepositoryImplementation } from './transaction.repository';

type MovementRow = {
  workspaceId: string;
  accountId: string;
  transactionId: string | null;
  cause: BalanceMovementCause;
  delta: number;
  balanceAfter: number;
  actorId: string;
};

type MovementWriter = {
  writeBalanceDeltas(
    tx: unknown,
    deltas: Map<string, bigint>,
    movement: {
      transactionId: string | null;
      cause: BalanceMovementCause;
      actorId: string;
    },
  ): Promise<void>;
};

function makeTx(balanceAfter = 900n) {
  const inserted: MovementRow[] = [];
  const tx = {
    update: jest.fn().mockReturnValue({
      set: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({
          returning: jest
            .fn()
            .mockResolvedValue([
              { balance: balanceAfter, workspaceId: 'ws-1' },
            ]),
        }),
      }),
    }),
    insert: jest.fn().mockReturnValue({
      values: jest.fn().mockImplementation((row: MovementRow) => {
        inserted.push(row);
        return { returning: jest.fn().mockResolvedValue([{ seq: 1 }]) };
      }),
    }),
  };

  return { tx, inserted };
}

function makeRepository() {
  return new TransactionRepositoryImplementation({
    db: {},
  } as unknown as DrizzleService);
}

describe('balance movement actor', () => {
  const cases = [
    BalanceMovementCause.TRANSACTION_CREATED,
    BalanceMovementCause.TRANSACTION_UPDATED,
    BalanceMovementCause.TRANSACTION_DELETED,
    BalanceMovementCause.STATUS_CHANGED,
    BalanceMovementCause.INVOICE_PAID,
    BalanceMovementCause.OPENING,
  ];

  it.each(cases)('persists a non-null %s actor', async (cause) => {
    const actorId = 'actor-'.concat(cause.toLowerCase());
    const repository = makeRepository() as unknown as MovementWriter;
    const { tx, inserted } = makeTx();

    await repository.writeBalanceDeltas(tx, new Map([['acc-1', -100n]]), {
      transactionId: 'tx-1',
      cause,
      actorId,
    });

    expect(inserted).toHaveLength(1);
    expect(inserted[0].actorId).toBe(actorId);
    expect(inserted[0].actorId).not.toBeNull();
    expect(inserted[0].cause).toBe(cause);
  });

  it('accepts a system actor for job-driven writes', async () => {
    const repository = makeRepository() as unknown as MovementWriter;
    const { tx, inserted } = makeTx();

    await repository.writeBalanceDeltas(tx, new Map([['acc-1', 100n]]), {
      transactionId: null,
      cause: BalanceMovementCause.INVOICE_PAID,
      actorId: 'system:pay-credit-card-invoice',
    });

    expect(inserted[0].actorId).toBe('system:pay-credit-card-invoice');
  });
});

type BatchPersister = {
  persistBatchTransactions(
    tx: unknown,
    params: {
      transactions: Transaction[];
      accounts: Map<string, AnyAccount>;
      actorId: string;
    },
  ): Promise<string[]>;
};

function makeCheckingAccount(
  id: string,
  balance: bigint,
  workspaceId = 'ws-1',
) {
  const created = CheckingAccount.create(
    {
      workspaceId,
      name: `Account ${id}`,
      type: AccountType.CHECKING,
      timezone: 'UTC',
      balance,
    },
    id,
  );
  if (created.isLeft()) throw created.value;
  return created.value;
}

function makeBatchTransaction(params: {
  id: string;
  accountId: string;
  destinationAccountId?: string | null;
  type: TransactionType;
  amount: bigint;
  status?: TransactionStatus;
}) {
  const created = Transaction.create(
    {
      workspaceId: 'ws-1',
      accountId: params.accountId,
      destinationAccountId: params.destinationAccountId ?? null,
      categoryId:
        params.type === TransactionType.TRANSFER
          ? SYSTEM_CATEGORY.TRANSFER.id
          : 'cat-1',
      title: `Tx ${params.id}`,
      amount: params.amount,
      date: new Date('2026-12-15T00:00:00Z'),
      type: params.type,
      status: params.status ?? TransactionStatus.COMPLETED,
    },
    params.id,
  );
  if (created.isLeft()) throw created.value;
  return created.value;
}

describe('persistBatchTransactions bulk balance movements', () => {
  it('updates each touched account once in ascending id order and bulk-inserts ordered movements', async () => {
    const repository = makeRepository() as unknown as BatchPersister;
    const insertedByTable = new Map<unknown, unknown[]>();
    let updateCalls = 0;

    const tx = {
      insert: jest.fn((table: unknown) => ({
        values: jest.fn((rows: unknown) => {
          const existing = insertedByTable.get(table) ?? [];
          existing.push(rows);
          insertedByTable.set(table, existing);
          if (table === schema.transactions) {
            const transactionRows = rows as { id: string }[];
            return {
              onConflictDoNothing: jest.fn().mockReturnValue({
                returning: jest
                  .fn()
                  .mockResolvedValue(transactionRows.map(({ id }) => ({ id }))),
              }),
            };
          }
          return {
            returning: jest.fn().mockResolvedValue([{ seq: 1 }]),
          };
        }),
      })),
      update: jest.fn(() => {
        updateCalls += 1;
        return {
          set: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              returning: jest
                .fn()
                .mockResolvedValue([
                  { id: 'acc', balance: 0, workspaceId: 'ws-1' },
                ]),
            }),
          }),
        };
      }),
    };

    const accounts = new Map<string, AnyAccount>([
      ['acc-b', makeCheckingAccount('acc-b', 2000n)],
      ['acc-a', makeCheckingAccount('acc-a', 5000n)],
    ]);

    const transactions = [
      makeBatchTransaction({
        id: 'tx-1',
        accountId: 'acc-a',
        type: TransactionType.EXPENSE,
        amount: 1000n,
      }),
      makeBatchTransaction({
        id: 'tx-2',
        accountId: 'acc-a',
        destinationAccountId: 'acc-b',
        type: TransactionType.TRANSFER,
        amount: 500n,
      }),
      makeBatchTransaction({
        id: 'tx-3',
        accountId: 'acc-a',
        type: TransactionType.INCOME,
        amount: 200n,
      }),
      makeBatchTransaction({
        id: 'tx-4',
        accountId: 'acc-a',
        type: TransactionType.EXPENSE,
        amount: 300n,
        status: TransactionStatus.PENDING,
      }),
    ];

    await repository.persistBatchTransactions(tx, {
      transactions,
      accounts,
      actorId: 'user-1',
    });

    expect(updateCalls).toBe(2);
    const movementInsertCalls = insertedByTable.get(schema.balanceMovements);
    expect(movementInsertCalls).toHaveLength(1);
    expect(movementInsertCalls?.[0]).toEqual([
      {
        workspaceId: 'ws-1',
        accountId: 'acc-a',
        transactionId: 'tx-1',
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        delta: -1000,
        balanceAfter: 4000,
        actorId: 'user-1',
      },
      {
        workspaceId: 'ws-1',
        accountId: 'acc-a',
        transactionId: 'tx-2',
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        delta: -500,
        balanceAfter: 3500,
        actorId: 'user-1',
      },
      {
        workspaceId: 'ws-1',
        accountId: 'acc-b',
        transactionId: 'tx-2',
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        delta: 500,
        balanceAfter: 2500,
        actorId: 'user-1',
      },
      {
        workspaceId: 'ws-1',
        accountId: 'acc-a',
        transactionId: 'tx-3',
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        delta: 200,
        balanceAfter: 3700,
        actorId: 'user-1',
      },
    ]);
  });
});

describe('transaction repository timeouts and db idempotency', () => {
  it('sets lock/statement timeouts and rejects duplicate transactionCreationKeyHash', async () => {
    const executedSql: unknown[] = [];
    const tx = {
      execute: jest.fn(async (query: unknown) => {
        executedSql.push(query);
      }),
      insert: jest.fn(() => ({
        values: jest.fn().mockReturnValue({
          onConflictDoNothing: jest.fn().mockReturnValue({
            returning: jest.fn().mockResolvedValue([]),
          }),
        }),
      })),
      select: jest.fn(),
    };
    const db = {
      transaction: jest.fn(async (cb: (client: unknown) => Promise<unknown>) =>
        cb(tx),
      ),
    };
    const repository = new TransactionRepositoryImplementation({
      db,
    } as unknown as DrizzleService);

    const transaction = makeBatchTransaction({
      id: 'tx-dup',
      accountId: 'acc-a',
      type: TransactionType.EXPENSE,
      amount: 100n,
    });

    const result = await repository.createWithBalanceUpdate(
      transaction,
      () => right(new Map()),
      { actorId: 'user-1', transactionCreationKeyHash: 'hash-1' },
    );

    expect(executedSql).toHaveLength(2);
    expect(tx.select).not.toHaveBeenCalled();
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(
      TransactionCreationAlreadyProcessedError,
    );
  });

  it('sets lock/statement timeouts and rejects duplicate recurringCreationKeyHash in createInstallmentPlan', async () => {
    const executedSql: unknown[] = [];
    const tx = {
      execute: jest.fn(async (query: unknown) => {
        executedSql.push(query);
      }),
      insert: jest.fn(() => ({
        values: jest.fn().mockReturnValue({
          onConflictDoNothing: jest.fn().mockReturnValue({
            returning: jest.fn().mockResolvedValue([]),
          }),
        }),
      })),
      select: jest.fn(),
    };
    const db = {
      transaction: jest.fn(async (cb: (client: unknown) => Promise<unknown>) =>
        cb(tx),
      ),
    };
    const repository = new TransactionRepositoryImplementation({
      db,
    } as unknown as DrizzleService);

    const recurringResult = RecurringTransaction.create(
      {
        workspaceId: 'ws-1',
        accountId: 'acc-a',
        categoryId: 'cat-1',
        title: 'Notebook',
        amount: 3333n,
        frequency: RecurrenceFrequency.MONTHLY,
        interval: 1,
        installmentCount: 3,
        type: TransactionType.EXPENSE,
        startDate: new Date('2026-12-15T00:00:00Z'),
        endDate: new Date('2027-02-15T00:00:00Z'),
      },
      'rec-dup',
    );
    if (recurringResult.isLeft()) throw recurringResult.value;

    const firstInstallment = makeBatchTransaction({
      id: 'tx-inst-1',
      accountId: 'acc-a',
      type: TransactionType.EXPENSE,
      amount: 3334n,
    });

    const result = await repository.createInstallmentPlan(
      { recurring: recurringResult.value, firstInstallment },
      { actorId: 'user-1', recurringCreationKeyHash: 'rec-hash-1' },
    );

    expect(executedSql).toHaveLength(2);
    expect(tx.select).not.toHaveBeenCalled();
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(RecurringCreationAlreadyProcessedError);
  });

  it('builds a depth-bounded recursive CTE for categoryId filtering', () => {
    const repository = makeRepository() as unknown as {
      categorySubtreeCondition: (
        workspaceId: string,
        categoryId: string,
      ) => { queryChunks: Array<{ value?: unknown }> };
    };

    const sqlExpr = repository.categorySubtreeCondition('ws-1', 'cat-parent');
    const fragments = sqlExpr.queryChunks
      .flatMap((chunk) => {
        if (typeof chunk === 'string') return [chunk];
        if (Array.isArray(chunk.value)) return chunk.value.map(String);
        return typeof chunk.value === 'string' ? [chunk.value] : [];
      })
      .join(' ');

    expect(fragments).toContain('WITH RECURSIVE category_tree');
    expect(fragments).toContain('ct.depth < 10');
    expect(fragments).toContain('cat-parent');
    expect(fragments).toContain('ws-1');
  });
});
