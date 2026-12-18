import { NotificationDeliveryRepositoryImplementation } from '@infra/databases/drizzle/repositories/notification-delivery.repository';
import { PushDispatchRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-dispatch.repository';
import { PushPreferenceRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-preference.repository';
import { PushSubscriptionRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-subscription.repository';
import { FrequentRepositoryImplementation } from '@infra/databases/drizzle/repositories/frequent.repository';
import { ReconcileBalancesJobService } from '@modules/transaction/jobs/reconcile-balances/reconcile-balances.service';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import {
  AccountType,
  BalanceMovementCause,
  RecurrenceFrequency,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { RecurringTransaction } from '@modules/transaction/entities/RecurringTransaction';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { right } from '@shared/core/errors/Either';
import { BatchCreationAlreadyProcessedError } from '@modules/transaction/errors/BatchCreationAlreadyProcessedError';
import { RecurringCreationAlreadyProcessedError } from '@modules/transaction/errors/RecurringCreationAlreadyProcessedError';
import { TransactionCreationAlreadyProcessedError } from '@modules/transaction/errors/TransactionCreationAlreadyProcessedError';
import { RecurringTransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/recurring-transaction.repository';
import { TransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/transaction.repository';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import postgres from 'postgres';

jest.setTimeout(180_000);
describe('batch persistence', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let repository: TransactionRepositoryImplementation;
  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withStartupTimeout(120_000)
      .start();
    client = postgres(container.getConnectionUri(), {
      max: 5,
      onnotice: () => undefined,
    });
    db = drizzle(client, { schema });
    await migrate(db, {
      migrationsFolder: resolve(__dirname, '../../../../../drizzle'),
    });
    repository = new TransactionRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
  });
  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });
  it('filters frequent transactions by workspace, status, type and visible category', async () => {
    const workspaceId = randomUUID();
    const otherWorkspace = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    const hiddenId = randomUUID();
    await db.insert(schema.workspaces).values([
      { id: workspaceId, name: 'WS' },
      { id: otherWorkspace, name: 'Other' },
    ]);
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: 'CHECKING',
    });
    await db.insert(schema.balanceMovements).values({
      workspaceId,
      accountId,
      cause: BalanceMovementCause.OPENING,
      delta: 0,
      balanceAfter: 0,
    });
    await db.insert(schema.categories).values([
      { id: categoryId, workspaceId, name: 'Food', type: 'EXPENSE' },
      {
        id: hiddenId,
        workspaceId,
        name: 'Hidden',
        type: 'EXPENSE',
        isHidden: true,
      },
    ]);
    const row = {
      workspaceId,
      accountId,
      categoryId,
      title: 'Food',
      amount: 100,
      date: new Date('2026-12-01T00:00:00Z'),
      status: 'COMPLETED',
      type: 'EXPENSE',
    };
    await db
      .insert(schema.transactions)
      .values([
        row,
        { ...row, status: 'PENDING' },
        { ...row, type: 'INCOME' },
        { ...row, categoryId: hiddenId },
      ]);
    const frequent = new FrequentRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    expect(await frequent.findRecent(workspaceId)).toHaveLength(1);
    expect(await frequent.findRecent(otherWorkspace)).toEqual([]);
  });
  it('excludes system payment categories and categories from other workspaces', async () => {
    const workspaceId = randomUUID();
    const otherWorkspace = randomUUID();
    const accountId = randomUUID();
    const foreignCategory = randomUUID();
    await db.insert(schema.workspaces).values([
      { id: workspaceId, name: 'WS' },
      { id: otherWorkspace, name: 'Other' },
    ]);
    await db
      .insert(schema.accounts)
      .values({ id: accountId, workspaceId, name: 'Card', type: 'CHECKING' });
    await db.insert(schema.balanceMovements).values({
      workspaceId,
      accountId,
      cause: BalanceMovementCause.OPENING,
      delta: 0,
      balanceAfter: 0,
    });
    await db.insert(schema.categories).values({
      id: foreignCategory,
      workspaceId: otherWorkspace,
      name: 'Foreign',
      type: 'EXPENSE',
    });
    const row = {
      workspaceId,
      accountId,
      categoryId: SYSTEM_CATEGORY.CREDIT_CARD_PAYMENT.id,
      title: 'Invoice',
      amount: 100,
      date: new Date('2026-12-01T00:00:00Z'),
      status: 'COMPLETED',
      type: 'EXPENSE',
    };
    await db
      .insert(schema.transactions)
      .values([
        row,
        row,
        { ...row, categoryId: foreignCategory },
        { ...row, categoryId: foreignCategory },
      ]);
    const frequent = new FrequentRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    expect(await frequent.findRecent(workspaceId)).toEqual([]);
  });
  it('limits recent rows to 300 and excludes transactions after account deletion', async () => {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'Limit' });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: 'CHECKING',
    });
    await db
      .insert(schema.categories)
      .values({ id: categoryId, workspaceId, name: 'Food', type: 'EXPENSE' });
    await db.insert(schema.transactions).values(
      Array.from({ length: 301 }, (_, i) => ({
        workspaceId,
        accountId,
        categoryId,
        title: `Item ${i}`,
        amount: 100,
        date: new Date(Date.UTC(2026, 0, 1) + i * 86400000),
        status: 'COMPLETED',
        type: 'EXPENSE',
      })),
    );
    const frequent = new FrequentRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    const rows = await frequent.findRecent(workspaceId);
    expect(rows).toHaveLength(300);
    expect(rows[0].title).toBe('Item 300');
    expect(rows.some((row) => row.title === 'Item 0')).toBe(false);
    await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
    expect(await frequent.findRecent(workspaceId)).toEqual([]);
  });
  it('claims notification periods atomically across concurrent executions', async () => {
    const userId = randomUUID();
    const workspaceId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.com`,
      name: 'User',
      passwordHash: 'hash',
    });
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'Workspace' });
    const repository = new NotificationDeliveryRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    const claim = {
      userId,
      workspaceId,
      type: 'hiatus_rescue' as const,
      periodKey: 'hiatus:2026-12-01',
    };
    const result = await Promise.all([
      repository.claim(claim),
      repository.claim(claim),
    ]);
    expect(result.filter(Boolean)).toHaveLength(1);
    expect(await repository.claim(claim)).toBeNull();
    expect(
      await repository.claim({ ...claim, periodKey: 'hiatus:2026-12-02' }),
    ).not.toBeNull();
  });
  it('ignores stale claims for the cap while retaining deduplication', async () => {
    const userId = randomUUID();
    const workspaceId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.com`,
      name: 'User',
      passwordHash: 'hash',
    });
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'Workspace' });
    const input = {
      userId,
      workspaceId,
      type: 'weekly_checkin' as const,
      periodKey: 'old',
    };
    await db
      .insert(schema.notificationDeliveries)
      .values({ ...input, createdAt: new Date(Date.now() - 6 * 60000) });
    const delivery = new NotificationDeliveryRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    expect(await delivery.claim(input)).toBeNull();
    expect(await delivery.claim({ ...input, periodKey: 'new' })).not.toBeNull();
    expect(
      await delivery.claim({ ...input, periodKey: 'newer' }),
    ).not.toBeNull();
  });
  it('caps concurrent claims across distinct notification periods at two', async () => {
    const userId = randomUUID();
    const workspaceId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.com`,
      name: 'User',
      passwordHash: 'hash',
    });
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'Workspace' });
    const repository = new NotificationDeliveryRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    const results = await Promise.all([
      repository.claim({
        userId,
        workspaceId,
        type: 'weekly_checkin',
        periodKey: '2026-W50',
      }),
      repository.claim({
        userId,
        workspaceId,
        type: 'hiatus_rescue',
        periodKey: 'hiatus:2026-12-01',
      }),
      repository.claim({
        userId,
        workspaceId,
        type: 'weekly_checkin',
        periodKey: '2026-W51',
      }),
    ]);
    expect(results.filter(Boolean)).toHaveLength(2);
  });
  it('persists push preferences per user and preserves existing fields on update', async () => {
    const userId = randomUUID();
    const workspaceId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.com`,
      name: 'User',
      passwordHash: 'hash',
    });
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'Workspace' });
    const repository = new PushPreferenceRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    expect(await repository.find(userId)).toBeNull();
    await repository.ensure(userId, workspaceId, 'UTC');
    await repository.update(userId, workspaceId, { weeklyCheckinDay: 3 });
    expect(await repository.find(userId)).toMatchObject({
      weeklyCheckinDay: 3,
      weeklyCheckinHour: 19,
      timezone: 'UTC',
    });
    expect(await repository.find(randomUUID())).toBeNull();
  });
  it('re-enables disabled push preferences on ensure with new workspace and timezone while preserving schedule', async () => {
    const userId = randomUUID();
    const oldWorkspace = randomUUID();
    const newWorkspace = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.com`,
      name: 'User',
      passwordHash: 'hash',
    });
    await db.insert(schema.workspaces).values([
      { id: oldWorkspace, name: 'Old Workspace' },
      { id: newWorkspace, name: 'New Workspace' },
    ]);
    const drizzleService = { db } as unknown as DrizzleService;
    const preferences = new PushPreferenceRepositoryImplementation(
      drizzleService,
    );
    const dispatch = new PushDispatchRepositoryImplementation(drizzleService);
    await preferences.ensure(userId, oldWorkspace, 'UTC');
    await preferences.update(userId, oldWorkspace, {
      weeklyCheckinEnabled: false,
      weeklyCheckinDay: 4,
      weeklyCheckinHour: 11,
      hiatusRescueEnabled: false,
    });
    await dispatch.disable(userId);
    await preferences.ensure(userId, newWorkspace, 'America/Recife');
    const [row] = await db
      .select()
      .from(schema.pushPreferences)
      .where(eq(schema.pushPreferences.userId, userId));
    expect(row).toMatchObject({
      userId,
      workspaceId: newWorkspace,
      enabled: true,
      timezone: 'America/Recife',
      weeklyCheckinEnabled: false,
      weeklyCheckinDay: 4,
      weeklyCheckinHour: 11,
      hiatusRescueEnabled: false,
    });
  });
  it('limits subscriptions, rebinds endpoints and isolates deletion by user', async () => {
    const first = randomUUID();
    const second = randomUUID();
    await db.insert(schema.users).values([
      {
        id: first,
        email: `${first}@example.com`,
        name: 'First',
        passwordHash: 'hash',
      },
      {
        id: second,
        email: `${second}@example.com`,
        name: 'Second',
        passwordHash: 'hash',
      },
    ]);
    const repository = new PushSubscriptionRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    const input = (i: number) => ({
      endpoint: `https://fcm.googleapis.com/${i}`,
      keys: { p256dh: 'key', auth: 'auth' },
      timezone: 'UTC',
    });
    for (let i = 0; i < 6; i++) await repository.upsert(first, input(i));
    expect(await repository.count(first)).toBe(5);
    await repository.upsert(first, input(5));
    expect(await repository.count(first)).toBe(5);
    await repository.remove(second, input(5).endpoint);
    expect(await repository.count(first)).toBe(5);
    await repository.upsert(second, input(5));
    expect(await repository.count(first)).toBe(4);
    expect(await repository.count(second)).toBe(1);
  });
  it('deduplicates external identifiers and preserves balances for historical imports', async () => {
    const databaseName = `ofx_${randomUUID().replace(/-/g, '')}`;
    await client.unsafe(`CREATE DATABASE "${databaseName}"`);
    const uri = new URL(container.getConnectionUri());
    uri.pathname = `/${databaseName}`;
    const isolatedClient = postgres(uri.toString(), {
      onnotice: () => undefined,
    });
    const db = drizzle(isolatedClient, { schema });
    try {
      await migrate(db, {
        migrationsFolder: resolve(__dirname, '../../../../../drizzle'),
      });
      const repository = new TransactionRepositoryImplementation({
        db,
      } as unknown as DrizzleService);
      const workspaceId = randomUUID();
      const accountId = randomUUID();
      const categoryId = randomUUID();
      await db
        .insert(schema.workspaces)
        .values({ id: workspaceId, name: 'OFX' });
      await db.insert(schema.accounts).values({
        id: accountId,
        workspaceId,
        name: 'Account',
        type: AccountType.CHECKING,
        balance: 10000,
      });
      await db.insert(schema.categories).values({
        id: categoryId,
        workspaceId,
        name: 'Food',
        type: TransactionType.EXPENSE,
      });
      const create = (externalId: string, affectsBalance = true) =>
        Transaction.create(
          {
            workspaceId,
            accountId,
            categoryId,
            externalId,
            affectsBalance,
            title: 'Food',
            amount: 1000n,
            date: new Date('2026-12-15T00:00:00Z'),
            type: TransactionType.EXPENSE,
            status: TransactionStatus.COMPLETED,
          },
          randomUUID(),
        ).value as Transaction;
      const batch = async (transactions: Transaction[]) =>
        repository.createBatchWithBalanceUpdate({
          transactions,
          keyHash: randomUUID(),
          workspaceId,
          actorId: randomUUID(),
        });
      const first = await batch([create('A'), create('A'), create('B')]);
      expect(first.isRight() && first.value.length).toBe(2);
      const second = await batch([create('A'), create('C'), create('C')]);
      expect(second.isRight() && second.value.length).toBe(1);
      const duplicate = await batch([create('A'), create('B'), create('C')]);
      expect(duplicate.isRight() && duplicate.value.length).toBe(0);
      const historical = await batch([create('D', false)]);
      expect(historical.isRight() && historical.value.length).toBe(1);
      const [account] = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, accountId));
      expect(account.balance).toBe(7000);
      const movements = await db
        .select()
        .from(schema.balanceMovements)
        .where(eq(schema.balanceMovements.workspaceId, workspaceId));
      expect(movements).toHaveLength(3);
      const rows = await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.workspaceId, workspaceId));
      expect(rows).toHaveLength(4);
      expect(rows.find((row) => row.externalId === 'D')?.affectsBalance).toBe(
        false,
      );
      await db.insert(schema.balanceMovements).values({
        workspaceId,
        accountId,
        cause: BalanceMovementCause.OPENING,
        delta: 10000,
        balanceAfter: 10000,
      });
      const reconciliation = new ReconcileBalancesJobService({
        db,
      } as unknown as DrizzleService);
      expect(await reconciliation.execute()).toEqual({
        accountsChecked: 1,
        uncovered: 0,
        divergences: [],
      });
      const historicalId = rows.find((row) => row.externalId === 'D')!.id;
      const context = { actorId: randomUUID() };
      expect(
        (
          await repository.updateWithBalanceEffect(
            historicalId,
            (current) => {
              current.updateDetails('Updated', null);
              return right(current);
            },
            context,
          )
        ).isRight(),
      ).toBe(true);
      expect(
        (
          await repository.deleteWithBalanceEffect(historicalId, context)
        ).isRight(),
      ).toBe(true);
      const [after] = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, accountId));
      expect(after.balance).toBe(7000);
      expect(await reconciliation.execute()).toEqual({
        accountsChecked: 1,
        uncovered: 0,
        divergences: [],
      });

      expect(
        await db
          .select()
          .from(schema.balanceMovements)
          .where(eq(schema.balanceMovements.workspaceId, workspaceId)),
      ).toHaveLength(4);
    } finally {
      await isolatedClient.end({ timeout: 5 });
      await client.unsafe(`DROP DATABASE "${databaseName}"`);
    }
  });
  it('persists once and does not change balances on replay', async () => {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    await db.insert(schema.workspaces).values({ id: workspaceId, name: 'WS' });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: AccountType.CHECKING,
      balance: 10000,
    });
    await db.insert(schema.categories).values({
      id: categoryId,
      workspaceId,
      name: 'Food',
      type: TransactionType.EXPENSE,
    });
    const create = () =>
      Transaction.create(
        {
          workspaceId,
          accountId,
          categoryId,
          title: 'Food',
          amount: 1000n,
          date: new Date('2026-12-15T00:00:00Z'),
          type: TransactionType.EXPENSE,
          status: TransactionStatus.COMPLETED,
        },
        randomUUID(),
      ).value as Transaction;
    const params = {
      transactions: [create(), create()],
      keyHash: 'key',
      workspaceId,
      actorId: randomUUID(),
    };
    expect(
      (await repository.createBatchWithBalanceUpdate(params)).isRight(),
    ).toBe(true);
    const replay = await repository.createBatchWithBalanceUpdate(params);
    expect(replay.value).toBeInstanceOf(BatchCreationAlreadyProcessedError);
    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(8000);
    expect(
      await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.workspaceId, workspaceId)),
    ).toHaveLength(2);
    expect(
      await db
        .select()
        .from(schema.balanceMovements)
        .where(eq(schema.balanceMovements.workspaceId, workspaceId)),
    ).toHaveLength(2);
  });
  it('rolls back all transactions and the key when a later expense fails', async () => {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'WS rollback' });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: AccountType.CASH,
      balance: 1500,
    });
    await db.insert(schema.categories).values({
      id: categoryId,
      workspaceId,
      name: 'Food',
      type: TransactionType.EXPENSE,
    });
    const create = () =>
      Transaction.create(
        {
          workspaceId,
          accountId,
          categoryId,
          title: 'Food',
          amount: 1000n,
          date: new Date('2026-12-15T00:00:00Z'),
          type: TransactionType.EXPENSE,
          status: TransactionStatus.COMPLETED,
        },
        randomUUID(),
      ).value as Transaction;
    const params = {
      transactions: [create(), create()],
      keyHash: randomUUID(),
      workspaceId,
      actorId: randomUUID(),
    };
    expect(
      (await repository.createBatchWithBalanceUpdate(params)).isLeft(),
    ).toBe(true);
    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(1500);
    expect(
      await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.workspaceId, workspaceId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.batchCreationKeys)
        .where(eq(schema.batchCreationKeys.workspaceId, workspaceId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.balanceMovements)
        .where(eq(schema.balanceMovements.workspaceId, workspaceId)),
    ).toHaveLength(0);
  });
  it('serializes concurrent retries and records a single batch', async () => {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'WS concurrent' });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: AccountType.CHECKING,
      balance: 5000,
    });
    await db.insert(schema.categories).values({
      id: categoryId,
      workspaceId,
      name: 'Food',
      type: TransactionType.EXPENSE,
    });
    const create = () =>
      Transaction.create(
        {
          workspaceId,
          accountId,
          categoryId,
          title: 'Food',
          amount: 1000n,
          date: new Date('2026-12-15T00:00:00Z'),
          type: TransactionType.EXPENSE,
          status: TransactionStatus.COMPLETED,
        },
        randomUUID(),
      ).value as Transaction;
    const keyHash = randomUUID();
    const actorId = randomUUID();
    const results = await Promise.all([
      repository.createBatchWithBalanceUpdate({
        transactions: [create()],
        keyHash,
        workspaceId,
        actorId,
      }),
      repository.createBatchWithBalanceUpdate({
        transactions: [create()],
        keyHash,
        workspaceId,
        actorId,
      }),
    ]);
    expect(results.filter((result) => result.isRight())).toHaveLength(1);
    expect(
      results.filter(
        (result) => result.value instanceof BatchCreationAlreadyProcessedError,
      ),
    ).toHaveLength(1);
    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(4000);
    expect(
      await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.workspaceId, workspaceId)),
    ).toHaveLength(1);
  });

  it('locks accounts in stable order for opposite transfers', async () => {
    const workspaceId = randomUUID();
    const accountA = randomUUID();
    const accountB = randomUUID();
    const actorId = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'WS transfers' });
    await db.insert(schema.accounts).values([
      {
        id: accountA,
        workspaceId,
        name: 'Account A',
        type: AccountType.CHECKING,
        balance: 5000,
      },
      {
        id: accountB,
        workspaceId,
        name: 'Account B',
        type: AccountType.CHECKING,
        balance: 5000,
      },
    ]);
    const create = (accountId: string, destinationAccountId: string) =>
      Transaction.create(
        {
          workspaceId,
          accountId,
          destinationAccountId,
          categoryId: SYSTEM_CATEGORY.TRANSFER.id,
          title: 'Transfer',
          amount: 1000n,
          date: new Date('2026-12-15T00:00:00Z'),
          type: TransactionType.TRANSFER,
          status: TransactionStatus.COMPLETED,
        },
        randomUUID(),
      ).value as Transaction;
    const results = await Promise.all([
      repository.createBatchWithBalanceUpdate({
        transactions: [create(accountA, accountB)],
        workspaceId,
        actorId,
        keyHash: randomUUID(),
      }),
      repository.createBatchWithBalanceUpdate({
        transactions: [create(accountB, accountA)],
        workspaceId,
        actorId,
        keyHash: randomUUID(),
      }),
    ]);
    expect(results.every((result) => result.isRight())).toBe(true);
    const accounts = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.workspaceId, workspaceId));
    expect(accounts.map((account) => account.balance)).toEqual([5000, 5000]);
    expect(
      await db
        .select()
        .from(schema.balanceMovements)
        .where(eq(schema.balanceMovements.workspaceId, workspaceId)),
    ).toHaveLength(4);
  });

  it('persists multi-transaction and transfer batch with sequential balance_movements', async () => {
    const workspaceId = randomUUID();
    const accountA = randomUUID();
    const accountB = randomUUID();
    const categoryExpense = randomUUID();
    const categoryIncome = randomUUID();
    const actorId = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'WS bulk batch' });
    await db.insert(schema.accounts).values([
      {
        id: accountA,
        workspaceId,
        name: 'Account A',
        type: AccountType.CHECKING,
        balance: 5000,
      },
      {
        id: accountB,
        workspaceId,
        name: 'Account B',
        type: AccountType.CHECKING,
        balance: 2000,
      },
    ]);
    await db.insert(schema.categories).values([
      {
        id: categoryExpense,
        workspaceId,
        name: 'Expense',
        type: TransactionType.EXPENSE,
      },
      {
        id: categoryIncome,
        workspaceId,
        name: 'Income',
        type: TransactionType.INCOME,
      },
    ]);

    const tx1 = Transaction.create(
      {
        workspaceId,
        accountId: accountA,
        categoryId: categoryExpense,
        title: 'Coffee',
        amount: 1000n,
        date: new Date('2026-12-15T00:00:00Z'),
        type: TransactionType.EXPENSE,
        status: TransactionStatus.COMPLETED,
      },
      randomUUID(),
    ).value as Transaction;
    const tx2 = Transaction.create(
      {
        workspaceId,
        accountId: accountA,
        destinationAccountId: accountB,
        categoryId: SYSTEM_CATEGORY.TRANSFER.id,
        title: 'Move',
        amount: 500n,
        date: new Date('2026-12-15T00:00:00Z'),
        type: TransactionType.TRANSFER,
        status: TransactionStatus.COMPLETED,
      },
      randomUUID(),
    ).value as Transaction;
    const tx3 = Transaction.create(
      {
        workspaceId,
        accountId: accountA,
        categoryId: categoryIncome,
        title: 'Refund',
        amount: 200n,
        date: new Date('2026-12-15T00:00:00Z'),
        type: TransactionType.INCOME,
        status: TransactionStatus.COMPLETED,
      },
      randomUUID(),
    ).value as Transaction;

    const result = await repository.createBatchWithBalanceUpdate({
      transactions: [tx1, tx2, tx3],
      workspaceId,
      actorId,
      keyHash: randomUUID(),
    });
    expect(result.isRight()).toBe(true);

    const [rowA] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountA));
    const [rowB] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountB));
    expect(rowA.balance).toBe(3700);
    expect(rowB.balance).toBe(2500);

    const movements = await db
      .select()
      .from(schema.balanceMovements)
      .where(eq(schema.balanceMovements.workspaceId, workspaceId))
      .orderBy(asc(schema.balanceMovements.seq));

    expect(movements).toHaveLength(4);
    expect(
      movements
        .filter((m) => m.accountId === accountA)
        .map((m) => ({
          transactionId: m.transactionId,
          delta: m.delta,
          balanceAfter: m.balanceAfter,
          cause: m.cause,
          actorId: m.actorId,
        })),
    ).toEqual([
      {
        transactionId: tx1.id,
        delta: -1000,
        balanceAfter: 4000,
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        actorId,
      },
      {
        transactionId: tx2.id,
        delta: -500,
        balanceAfter: 3500,
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        actorId,
      },
      {
        transactionId: tx3.id,
        delta: 200,
        balanceAfter: 3700,
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        actorId,
      },
    ]);
    expect(
      movements
        .filter((m) => m.accountId === accountB)
        .map((m) => ({
          transactionId: m.transactionId,
          delta: m.delta,
          balanceAfter: m.balanceAfter,
          cause: m.cause,
          actorId: m.actorId,
        })),
    ).toEqual([
      {
        transactionId: tx2.id,
        delta: 500,
        balanceAfter: 2500,
        cause: BalanceMovementCause.TRANSACTION_CREATED,
        actorId,
      },
    ]);
  });

  it('rejects duplicate transactionCreationKeyHash in createWithBalanceUpdate', async () => {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    const actorId = randomUUID();
    const keyHash = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'WS tx idem' });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: AccountType.CHECKING,
      balance: 5000,
    });
    await db.insert(schema.categories).values({
      id: categoryId,
      workspaceId,
      name: 'Food',
      type: TransactionType.EXPENSE,
    });

    const makeTx = () =>
      Transaction.create(
        {
          workspaceId,
          accountId,
          categoryId,
          title: 'Lunch',
          amount: 1000n,
          date: new Date('2026-12-15T00:00:00Z'),
          type: TransactionType.EXPENSE,
          status: TransactionStatus.COMPLETED,
        },
        randomUUID(),
      ).value as Transaction;

    const first = await repository.createWithBalanceUpdate(
      makeTx(),
      () => right(new Map([[accountId, -1000n]])),
      { actorId, transactionCreationKeyHash: keyHash },
    );
    const second = await repository.createWithBalanceUpdate(
      makeTx(),
      () => right(new Map([[accountId, -1000n]])),
      { actorId, transactionCreationKeyHash: keyHash },
    );

    expect(first.isRight()).toBe(true);
    expect(second.isLeft()).toBe(true);
    expect(second.value).toBeInstanceOf(
      TransactionCreationAlreadyProcessedError,
    );

    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(4000);
    expect(
      await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.workspaceId, workspaceId)),
    ).toHaveLength(1);
  });

  it('rejects duplicate recurringCreationKeyHash in createInstallmentPlan and recurringRepository.create', async () => {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const categoryId = randomUUID();
    const actorId = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: workspaceId, name: 'WS rec idem' });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Account',
      type: AccountType.CHECKING,
      balance: 10000,
    });
    await db.insert(schema.categories).values({
      id: categoryId,
      workspaceId,
      name: 'Compras',
      type: TransactionType.EXPENSE,
    });

    const makePlan = () => {
      const recurring = RecurringTransaction.create(
        {
          workspaceId,
          accountId,
          categoryId,
          title: 'Notebook',
          amount: 1000n,
          frequency: RecurrenceFrequency.MONTHLY,
          interval: 1,
          installmentCount: 3,
          type: TransactionType.EXPENSE,
          startDate: new Date('2026-12-15T00:00:00Z'),
          endDate: new Date('2027-02-15T00:00:00Z'),
        },
        randomUUID(),
      ).value as RecurringTransaction;
      const firstInstallment = Transaction.create(
        {
          workspaceId,
          accountId,
          categoryId,
          title: 'Notebook',
          amount: 1000n,
          date: new Date('2026-12-15T00:00:00Z'),
          type: TransactionType.EXPENSE,
          status: TransactionStatus.COMPLETED,
          recurringId: recurring.id,
        },
        randomUUID(),
      ).value as Transaction;
      return { recurring, firstInstallment };
    };

    const installmentKey = randomUUID();
    const firstPlan = await repository.createInstallmentPlan(makePlan(), {
      actorId,
      recurringCreationKeyHash: installmentKey,
    });
    const duplicatePlan = await repository.createInstallmentPlan(makePlan(), {
      actorId,
      recurringCreationKeyHash: installmentKey,
    });

    expect(firstPlan.isRight()).toBe(true);
    expect(duplicatePlan.isLeft()).toBe(true);
    expect(duplicatePlan.value).toBeInstanceOf(
      RecurringCreationAlreadyProcessedError,
    );

    const recurringRepo = new RecurringTransactionRepositoryImplementation({
      db,
    } as unknown as DrizzleService);
    const recurringKey = randomUUID();
    await recurringRepo.create(makePlan().recurring, {
      recurringCreationKeyHash: recurringKey,
    });
    await expect(
      recurringRepo.create(makePlan().recurring, {
        recurringCreationKeyHash: recurringKey,
      }),
    ).rejects.toBeInstanceOf(RecurringCreationAlreadyProcessedError);
  });

  it('expands parent categoryId filter to all descendants while isolating leaf, sibling and cross-workspace categories', async () => {
    const workspaceId = randomUUID();
    const otherWorkspaceId = randomUUID();
    const accountId = randomUUID();
    const otherAccountId = randomUUID();
    const parentId = randomUUID();
    const childId = randomUUID();
    const grandchildId = randomUUID();
    const siblingId = randomUUID();
    const otherParentId = randomUUID();
    const otherChildId = randomUUID();

    await db.insert(schema.workspaces).values([
      { id: workspaceId, name: 'WS Cat Tree' },
      { id: otherWorkspaceId, name: 'WS Other Tree' },
    ]);
    await db.insert(schema.accounts).values([
      {
        id: accountId,
        workspaceId,
        name: 'Checking',
        type: AccountType.CHECKING,
        balance: 0,
      },
      {
        id: otherAccountId,
        workspaceId: otherWorkspaceId,
        name: 'Other Checking',
        type: AccountType.CHECKING,
        balance: 0,
      },
    ]);
    await db.insert(schema.categories).values([
      { id: parentId, workspaceId, name: 'Food', type: 'EXPENSE' },
      {
        id: childId,
        workspaceId,
        name: 'Dining Out',
        type: 'EXPENSE',
        parentId,
      },
      {
        id: grandchildId,
        workspaceId,
        name: 'Coffee',
        type: 'EXPENSE',
        parentId: childId,
      },
      { id: siblingId, workspaceId, name: 'Transport', type: 'EXPENSE' },
      {
        id: otherParentId,
        workspaceId: otherWorkspaceId,
        name: 'Food',
        type: 'EXPENSE',
      },
      {
        id: otherChildId,
        workspaceId: otherWorkspaceId,
        name: 'Dining Out',
        type: 'EXPENSE',
        parentId: otherParentId,
      },
    ]);

    const txDate = new Date('2026-12-10T00:00:00Z');
    await db.insert(schema.transactions).values([
      {
        id: randomUUID(),
        workspaceId,
        accountId,
        categoryId: parentId,
        title: 'Market',
        amount: 1000,
        date: txDate,
        type: 'EXPENSE',
        status: 'COMPLETED',
      },
      {
        id: randomUUID(),
        workspaceId,
        accountId,
        categoryId: childId,
        title: 'Dinner',
        amount: 2000,
        date: txDate,
        type: 'EXPENSE',
        status: 'COMPLETED',
      },
      {
        id: randomUUID(),
        workspaceId,
        accountId,
        categoryId: grandchildId,
        title: 'Espresso',
        amount: 500,
        date: txDate,
        type: 'EXPENSE',
        status: 'COMPLETED',
      },
      {
        id: randomUUID(),
        workspaceId,
        accountId,
        categoryId: siblingId,
        title: 'Bus',
        amount: 700,
        date: txDate,
        type: 'EXPENSE',
        status: 'COMPLETED',
      },
      {
        id: randomUUID(),
        workspaceId: otherWorkspaceId,
        accountId: otherAccountId,
        categoryId: otherChildId,
        title: 'Foreign Dinner',
        amount: 9000,
        date: txDate,
        type: 'EXPENSE',
        status: 'COMPLETED',
      },
    ]);

    const parentList = await repository.listTransactionsByWorkspaceId({
      workspaceId,
      categoryId: parentId,
      page: 1,
      pageSize: 20,
    });
    expect(parentList.total).toBe(3);
    expect(parentList.transactions.map((t) => t.title).sort()).toEqual([
      'Dinner',
      'Espresso',
      'Market',
    ]);

    const parentTotals = await repository.sumTransactionsByWorkspaceId({
      workspaceId,
      categoryId: parentId,
    });
    expect(parentTotals.expenseCents).toBe(3500);

    const leafList = await repository.listTransactionsByWorkspaceId({
      workspaceId,
      categoryId: grandchildId,
      page: 1,
      pageSize: 20,
    });
    expect(leafList.total).toBe(1);
    expect(leafList.transactions[0].title).toBe('Espresso');

    const crossWsList = await repository.listTransactionsByWorkspaceId({
      workspaceId,
      categoryId: otherParentId,
      page: 1,
      pageSize: 20,
    });
    expect(crossWsList.total).toBe(0);
    expect(crossWsList.transactions).toEqual([]);
  });
});
