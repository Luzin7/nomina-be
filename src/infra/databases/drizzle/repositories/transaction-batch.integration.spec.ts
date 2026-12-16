import { NotificationDeliveryRepositoryImplementation } from '@infra/databases/drizzle/repositories/notification-delivery.repository';
import { PushDispatchRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-dispatch.repository';
import { PushPreferenceRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-preference.repository';
import { PushSubscriptionRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-subscription.repository';
import { FrequentRepositoryImplementation } from '@infra/databases/drizzle/repositories/frequent.repository';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import {
  AccountType,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { BatchCreationAlreadyProcessedError } from '@modules/transaction/errors/BatchCreationAlreadyProcessedError';
import { TransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/transaction.repository';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { eq } from 'drizzle-orm';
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
});
