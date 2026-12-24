import { AccountNotFoundError } from '@modules/account/errors';
import {
  TransactionAccountsChangedError,
  TransactionNotFoundError,
} from '@modules/transaction/errors';
import { TransactionStatus } from '@constants/enums';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { fail } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { AccountRepositoryImplementation } from '@infra/databases/drizzle/repositories/account.repository';
import { BudgetRepositoryImplementation } from '@infra/databases/drizzle/repositories/budget.repository';
import { CategoryRepositoryImplementation } from '@infra/databases/drizzle/repositories/category.repository';
import { ShoppingRepositoryImplementation } from '@infra/databases/drizzle/repositories/shopping.repository';
import { WorkspaceRepositoryImplementation } from '@infra/databases/drizzle/repositories/workspace.repository';
import { TransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/transaction.repository';
import {
  ShoppingCategoryRequiredError,
  ShoppingCheckoutConflictError,
  ShoppingExistingTransactionInvalidError,
  ShoppingPurchasedMonthMismatchError,
  ShoppingReferenceNotFoundError,
  ShoppingTransactionAlreadyLinkedError,
} from '@modules/shopping/errors';
import { CreateShoppingCheckoutService } from '@modules/shopping/services/create-shopping-checkout.service';
import { GetCurrentShoppingTripService } from '@modules/shopping/services/get-current-shopping-trip.service';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import { right } from '@shared/core/errors/Either';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import * as schema from '../schema';

jest.setTimeout(90000);

describe('shopping persistence and concurrency', () => {
  const statements: string[] = [];
  const accountLocks: unknown[][] = [];
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let drizzleService: DrizzleService;
  let accountRepo: AccountRepositoryImplementation;
  let transactionRepo: TransactionRepositoryImplementation;
  let shoppingRepo: ShoppingRepositoryImplementation;
  let categoryRepo: CategoryRepositoryImplementation;
  let tripService: GetCurrentShoppingTripService;
  let checkoutService: CreateShoppingCheckoutService;

  const seedWorkspace = async () => {
    const workspaceId = randomUUID();
    const userId = randomUUID();
    const accountId = randomUUID();
    const supermercadoId = randomUUID();
    const childCategoryId = randomUUID();

    await db.insert(schema.workspaces).values({
      id: workspaceId,
      name: 'Mercado',
      timezone: 'America/Recife',
    });
    await db.insert(schema.users).values({
      id: userId,
      name: 'Comprador',
      email: `${userId}@example.com`,
      passwordHash: 'hash',
    });
    await db.insert(schema.accounts).values({
      id: accountId,
      workspaceId,
      name: 'Conta Corrente',
      type: 'CHECKING',
      balance: 100_000,
    });
    await db.insert(schema.categories).values([
      {
        id: supermercadoId,
        workspaceId,
        name: 'Supermercado',
        type: 'EXPENSE',
        parentId: null,
      },
      {
        id: childCategoryId,
        workspaceId,
        name: 'Mercearia',
        type: 'EXPENSE',
        parentId: supermercadoId,
      },
    ]);

    return { workspaceId, userId, accountId, supermercadoId, childCategoryId };
  };

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine')
      .withStartupTimeout(60000)
      .start();
    client = postgres(container.getConnectionUri(), {
      max: 8,
      debug: (_, query, parameters) => {
        if (/from "accounts".*order by .*for update/i.test(query)) {
          accountLocks.push([...parameters]);
        }
        statements.push(query);
      },
      onnotice: () => undefined,
    });
    db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    drizzleService = new DrizzleService(db);
    shoppingRepo = new ShoppingRepositoryImplementation(drizzleService);
    categoryRepo = new CategoryRepositoryImplementation(drizzleService);
    accountRepo = new AccountRepositoryImplementation(drizzleService);
    transactionRepo = new TransactionRepositoryImplementation(drizzleService);
    const cache: CacheProvider = {
      isEnabled: true,
      incrementCounter: async () => 1,
      readCounter: async () => 1,
      get: async () => null,
      set: async () => true,
      del: async () => true,
      exists: async () => false,
      acquireLock: async () => null,
      releaseLock: async () => true,
      delByPattern: async () => 0,
    };
    const timezoneService = new GetWorkspaceTimezoneService(
      new WorkspaceRepositoryImplementation(drizzleService),
      cache,
    );

    tripService = new GetCurrentShoppingTripService(
      shoppingRepo,
      new BudgetRepositoryImplementation(drizzleService),
      timezoneService,
      new DayJsDateProvider(),
    );
    checkoutService = new CreateShoppingCheckoutService(
      shoppingRepo,
      accountRepo,
      transactionRepo,
      timezoneService,
      new DayJsDateProvider(),
      cache,
    );
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('enforces normalized name and non-null barcode uniqueness within a workspace', async () => {
    const { workspaceId } = await seedWorkspace();
    const insert = (normalizedName: string, gtin: string | null) =>
      client`insert into shopping_products (id,workspace_id,display_name,normalized_name,last_unit,gtin) values (${randomUUID()},${workspaceId},'Café',${normalizedName},'un',${gtin})`;

    await insert('cafe', null);
    await insert('leite', null);
    await insert('pao', '123');
    await expect(insert('cafe', '456')).rejects.toMatchObject({
      code: '23505',
    });
    await expect(insert('arroz', '123')).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('handles concurrent identical checkouts with one debit and rejects divergent replay', async () => {
    const { workspaceId, userId, accountId } = await seedWorkspace();
    const input = {
      workspaceId,
      sub: userId,
      clientCheckoutId: 'concurrent-1',
      monthKey: '2026-01',
      accountId,
      purchasedAt: '2026-01-15T12:00:00-03:00',
      totalPaidCents: 2_500,
      items: [
        {
          name: 'Café',
          quantityMilli: 1000,
          unit: 'pct' as const,
          unitPriceCents: 2_200,
        },
      ],
    };

    const [first, second] = await Promise.all([
      checkoutService.execute(input),
      checkoutService.execute(input),
    ]);

    expect(first.isRight()).toBe(true);
    expect(second.isRight()).toBe(true);
    if (first.isRight() && second.isRight()) {
      expect(second.value.id).toBe(first.value.id);
      expect(second.value.transactionId).toBe(first.value.transactionId);
      expect(first.value.adjustmentCents).toBe(300);
    }

    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(97_500);

    const txs = await db
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.workspaceId, workspaceId));
    expect(txs).toHaveLength(1);

    const divergent = await checkoutService.execute({
      ...input,
      totalPaidCents: 2_600,
    });
    expect(divergent.isLeft()).toBe(true);
    expect(divergent.value).toBeInstanceOf(ShoppingCheckoutConflictError);
  });

  const line = (name: string, unitPriceCents = 100) => ({
    name,
    quantityMilli: 1000,
    unit: 'un' as const,
    unitPriceCents,
  });

  const purchase = ({
    workspaceId,
    userId,
    accountId,
  }: Awaited<ReturnType<typeof seedWorkspace>>) => ({
    workspaceId,
    sub: userId,
    accountId,
    clientCheckoutId: randomUUID(),
    monthKey: '2026-01',
    purchasedAt: '2026-01-15',
    totalPaidCents: 100,
  });

  it('distinguishes missing category, budget and allocation from an available budget', async () => {
    const { workspaceId, supermercadoId } = await seedWorkspace();
    const current = async () => {
      const result = await tripService.execute({
        workspaceId,
        monthKey: '2026-01',
      });
      if (result.isLeft()) throw result.value;
      return result.value;
    };
    expect(await current()).toMatchObject({
      supermercadoBudgetStatus: 'no_budget',
      supermercadoBudget: null,
    });
    const budgetId = randomUUID();
    await db.insert(schema.budgets).values({
      id: budgetId,
      workspaceId,
      effectiveFrom: new Date('2026-01-01T03:00:00Z'),
      mode: 'fixed',
    });
    expect(await current()).toMatchObject({
      supermercadoBudgetStatus: 'no_allocation',
      supermercadoBudget: null,
    });
    await db.insert(schema.budgetAllocations).values({
      budgetId,
      categoryId: supermercadoId,
      groupName: 'Essenciais',
      groupOrder: 1,
      categoryOrder: 1,
      targetCents: 25000,
    });
    expect(await current()).toMatchObject({
      supermercadoBudgetStatus: 'available',
      supermercadoBudget: {
        categoryId: supermercadoId,
        allocatedCents: 25000,
        spentCents: 0,
        remainingCents: 25000,
      },
    });
    await db
      .update(schema.categories)
      .set({ name: 'Mercado' })
      .where(eq(schema.categories.id, supermercadoId));
    expect(await current()).toMatchObject({
      supermercadoBudgetStatus: 'category_missing',
      supermercadoBudget: null,
    });
  });

  it('treats a hidden supermarket root as missing for both budget and checkout', async () => {
    const ws = await seedWorkspace();
    await db
      .update(schema.categories)
      .set({ isHidden: true })
      .where(eq(schema.categories.id, ws.supermercadoId));
    const trip = await tripService.execute({
      workspaceId: ws.workspaceId,
      monthKey: '2026-01',
    });
    expect(trip.value).toMatchObject({
      supermercadoBudgetStatus: 'category_missing',
      supermercadoBudget: null,
    });
    const checkout = await checkoutService.execute({
      ...purchase(ws),
      items: [line('Leite')],
    });
    expect(checkout.value).toBeInstanceOf(ShoppingCategoryRequiredError);
    expect((await accountRepo.findById(ws.accountId))?.balance).toBe(100_000n);
  });

  it('checks the attached expense month at the Recife midnight boundary', async () => {
    const ws = await seedWorkspace();
    const existingTransactionId = randomUUID();
    await db.insert(schema.transactions).values({
      id: existingTransactionId,
      workspaceId: ws.workspaceId,
      accountId: ws.accountId,
      categoryId: ws.supermercadoId,
      title: 'Mercado',
      amount: 100,
      date: new Date('2026-01-01T02:59:59Z'),
      type: 'EXPENSE',
      status: 'COMPLETED',
    });
    const input = {
      ...purchase(ws),
      existingTransactionId,
      items: [line('Banana')],
    };
    const rejected = await checkoutService.execute(input);
    expect(rejected.value).toBeInstanceOf(ShoppingPurchasedMonthMismatchError);
    expect(
      await shoppingRepo.findCheckoutByTransactionId(
        ws.workspaceId,
        existingTransactionId,
      ),
    ).toBeNull();
    await db
      .update(schema.transactions)
      .set({ date: new Date('2026-01-01T03:00:00Z') })
      .where(eq(schema.transactions.id, existingTransactionId));
    expect((await checkoutService.execute(input)).isRight()).toBe(true);
  });

  it('batches inserts and updates for 500 products and retains all receipt lines', async () => {
    const ws = await seedWorkspace();
    const items = Array.from({ length: 500 }, (_, index) =>
      line(`Produto ${index}`),
    );
    statements.length = 0;
    const first = await checkoutService.execute({
      ...purchase(ws),
      items,
      totalPaidCents: 50000,
    });
    if (first.isLeft()) throw first.value;
    expect(first.value.items).toHaveLength(500);
    expect(new Set(first.value.items.map((item) => item.productId)).size).toBe(
      500,
    );
    expect(
      statements.filter((query) =>
        /insert into "shopping_products"/i.test(query),
      ),
    ).toHaveLength(1);
    expect(
      statements.filter((query) => /insert into "shopping_items"/i.test(query)),
    ).toHaveLength(1);
    statements.length = 0;
    const second = await checkoutService.execute({
      ...purchase(ws),
      totalPaidCents: 100000,
      items: first.value.items.map((item, index) => ({
        ...line(item.nameSnapshot, 200),
        productId: index % 2 === 0 ? item.productId : null,
      })),
    });
    if (second.isLeft()) throw second.value;
    expect(second.value.items.map((item) => item.productId)).toEqual(
      first.value.items.map((item) => item.productId),
    );
    expect(
      statements.filter((query) => /update "?shopping_products"?/i.test(query)),
    ).toHaveLength(1);
    expect(
      statements.filter((query) => /from "?shopping_products"?/i.test(query))
        .length,
    ).toBeLessThanOrEqual(4);
    const products = await shoppingRepo.searchProducts(ws.workspaceId, '', 500);
    expect(
      products.filter((product) => product.lastUnitPriceCents === 200),
    ).toHaveLength(500);
  });

  it.each([true, false])(
    'resolves opposite id and name references across accounts and months (new product: %s)',
    async (newProduct) => {
      const ws = await seedWorkspace();
      const accountId = randomUUID();
      await db.insert(schema.accounts).values({
        id: accountId,
        workspaceId: ws.workspaceId,
        name: 'Outra conta',
        type: 'CHECKING',
        balance: 100000,
      });
      const [rice, coffee] = await db
        .insert(schema.shoppingProducts)
        .values(
          (newProduct ? ['arroz', 'cafe'] : ['arroz', 'cafe', 'feijao']).map(
            (normalizedName) => ({
              workspaceId: ws.workspaceId,
              normalizedName,
              displayName: normalizedName,
              lastUnit: 'un' as const,
            }),
          ),
        )
        .returning();
      const [older, newer] = await Promise.all([
        checkoutService.execute({
          ...purchase(ws),
          totalPaidCents: 300,
          items: [
            { ...line('Arroz'), productId: rice.id },
            line('Café'),
            line('Feijão'),
          ],
        }),
        checkoutService.execute({
          ...purchase(ws),
          accountId,
          monthKey: '2026-02',
          purchasedAt: '2026-02-01',
          totalPaidCents: 800,
          items: [
            { ...line('Café', 200), productId: coffee.id },
            line('Arroz', 200),
            line('Feijão', 200),
            line(' FEIJAO ', 200),
          ],
        }),
      ]);
      if (older.isLeft()) throw older.value;
      if (newer.isLeft()) throw newer.value;
      const beansId = older.value.items[2].productId;
      expect(beansId).toEqual(expect.any(String));
      expect(older.value.items.map((item) => item.productId)).toEqual([
        rice.id,
        coffee.id,
        beansId,
      ]);
      expect(newer.value.items.map((item) => item.productId)).toEqual([
        coffee.id,
        rice.id,
        beansId,
        beansId,
      ]);
      const products = await shoppingRepo.searchProducts(
        ws.workspaceId,
        '',
        10,
      );
      expect(products.map((product) => product.lastUnitPriceCents)).toEqual([
        200, 200, 200,
      ]);
    },
  );

  it('applies named overrides after explicit IDs without losing the priced unit', async () => {
    const ws = await seedWorkspace();
    const [product] = await db
      .insert(schema.shoppingProducts)
      .values({
        workspaceId: ws.workspaceId,
        normalizedName: 'cafe',
        displayName: 'Café',
        lastUnit: 'un',
      })
      .returning();
    const result = await checkoutService.execute({
      ...purchase(ws),
      items: [
        {
          ...line('Café'),
          unitPriceCents: null,
          categoryId: ws.childCategoryId,
        },
        {
          ...line('Café'),
          unit: 'pct',
          productId: product.id,
          categoryId: ws.supermercadoId,
        },
      ],
    });
    if (result.isLeft()) throw result.value;
    expect(result.value.items.map((item) => item.productId)).toEqual([
      product.id,
      product.id,
    ]);
    expect(
      await shoppingRepo.findProductById(ws.workspaceId, product.id),
    ).toMatchObject({
      defaultCategoryId: ws.childCategoryId,
      lastUnit: 'pct',
      lastUnitPriceCents: 100,
    });
  });

  const seedExpense = async (ws: Awaited<ReturnType<typeof seedWorkspace>>) => {
    const existingTransactionId = randomUUID();
    await db.insert(schema.transactions).values({
      id: existingTransactionId,
      workspaceId: ws.workspaceId,
      accountId: ws.accountId,
      categoryId: ws.supermercadoId,
      title: 'Mercado',
      amount: 100,
      date: new Date('2026-01-15T12:00:00Z'),
      type: 'EXPENSE',
      status: 'COMPLETED',
    });
    return existingTransactionId;
  };

  type WorkspaceFixture = Awaited<ReturnType<typeof seedWorkspace>>;

  const withAccountContention = async <Owner, Waiter>(
    accountId: string,
    owner: () => Promise<Owner>,
    waiter: () => Promise<Waiter>,
  ) => {
    const locked = Promise.withResolvers<void>();
    const mutation = db.transaction(async (tx) => {
      await tx
        .select({ id: schema.accounts.id })
        .from(schema.accounts)
        .where(eq(schema.accounts.id, accountId))
        .for('update');
      locked.resolve();
      for (let attempt = 0; attempt < 100; attempt++) {
        const waiting = await tx.execute(sql`
          select 1 from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
        `);
        if (waiting.length > 0) return drizzleService.runWithin(tx, owner);
        await delay(10);
      }
      fail('Concurrent operation did not wait for the account lock');
    });
    return Promise.all([mutation, locked.promise.then(waiter)]);
  };

  const attachDuringMutation = async <Result>(
    mutate: (id: string, ws: WorkspaceFixture) => Promise<Result>,
  ) => {
    const ws = await seedWorkspace();
    const existingTransactionId = await seedExpense(ws);
    statements.length = 0;
    const [result, attached] = await withAccountContention(
      ws.accountId,
      () => mutate(existingTransactionId, ws),
      () =>
        checkoutService.execute({
          ...purchase(ws),
          existingTransactionId,
          items: [line('Arroz')],
        }),
    );
    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, ws.accountId));
    return { attached, existingTransactionId, ws, account, result };
  };

  const expectAccountBeforeTransaction = () => {
    const account = statements.findIndex((query) =>
      /from "accounts".*order by .*for update/i.test(query),
    );
    const expense = statements.findIndex((query) =>
      /from "transactions".*for update/i.test(query),
    );
    expect(account).toBeGreaterThanOrEqual(0);
    expect(account).toBeLessThan(expense);
  };

  it('attaches after a concurrent expense edit without another debit', async () => {
    const { attached, existingTransactionId, account } =
      await attachDuringMutation(async (id, { userId: actorId }) => {
        const edited = await transactionRepo.updateWithBalanceEffect(
          id,
          (current) => {
            current.updateDetails('Mercado Central', null);
            return right(current);
          },
          { actorId },
        );
        if (edited.isLeft()) throw edited.value;
      });
    if (attached.isLeft()) throw attached.value;
    expect(attached.value.transactionId).toBe(existingTransactionId);
    const expense = await transactionRepo.findUniqueById(existingTransactionId);
    expectAccountBeforeTransaction();
    expect(expense?.title).toBe('Mercado Central');
    expect(account.balance).toBe(100_000);
  });

  it('rejects attachment after concurrent expense deletion and refunds once', async () => {
    const { attached, existingTransactionId, ws, account } =
      await attachDuringMutation(async (id, { userId: actorId }) => {
        const deleted = await transactionRepo.deleteWithBalanceEffect(id, {
          actorId,
        });
        expect(deleted.value).toBe(true);
      });
    expect(attached.value).toBeInstanceOf(
      ShoppingExistingTransactionInvalidError,
    );
    expect(
      await transactionRepo.findUniqueById(existingTransactionId),
    ).toBeNull();
    expect(
      await shoppingRepo.findTripByMonth(ws.workspaceId, '2026-01'),
    ).toBeNull();
    expectAccountBeforeTransaction();
    expect(account.balance).toBe(100_100);
  });

  it('rejects attachment after a concurrent account cascade', async () => {
    const { attached, existingTransactionId, ws, account } =
      await attachDuringMutation((_, workspace) =>
        accountRepo.delete(workspace.accountId),
      );
    expect(attached.value).toBeInstanceOf(
      ShoppingExistingTransactionInvalidError,
    );
    expect(account).toBeUndefined();
    expect(
      await transactionRepo.findUniqueById(existingTransactionId),
    ).toBeNull();
    expect(
      await shoppingRepo.findTripByMonth(ws.workspaceId, '2026-01'),
    ).toBeNull();
  });

  it('revalidates the expense after a concurrent status change', async () => {
    const { attached, result, account } = await attachDuringMutation(
      (transactionId, ws) =>
        transactionRepo.updateStatusWithBalanceEffect(
          {
            transactionId,
            workspaceId: ws.workspaceId,
            status: TransactionStatus.PENDING,
          },
          { actorId: ws.userId },
        ),
    );
    if (result.isLeft()) throw result.value;
    expectAccountBeforeTransaction();
    expect(attached.value).toBeInstanceOf(
      ShoppingExistingTransactionInvalidError,
    );
    expect(account.balance).toBe(100_100);
  });

  it('creates and attaches concurrently in the same account and month with only one debit', async () => {
    const {
      result: created,
      attached,
      existingTransactionId,
      ws,
      account,
    } = await attachDuringMutation((_, workspace) =>
      checkoutService.execute({
        ...purchase(workspace),
        items: [line('Arroz')],
      }),
    );
    if (created.isLeft()) throw created.value;
    if (attached.isLeft()) throw attached.value;
    expect(attached.value.transactionId).toBe(existingTransactionId);
    expect(created.value.transactionId).not.toBe(existingTransactionId);
    expect(attached.value.tripId).toBe(created.value.tripId);
    expect(
      await shoppingRepo.findCheckoutsByTrip(
        ws.workspaceId,
        created.value.tripId,
      ),
    ).toHaveLength(2);
    expect(account.balance).toBe(99_900);
  });

  const addAccount = async (ws: WorkspaceFixture) => {
    const [row] = await db
      .insert(schema.accounts)
      .values({
        id: randomUUID(),
        workspaceId: ws.workspaceId,
        name: randomUUID(),
        type: 'CHECKING',
        balance: 100_000,
      })
      .returning();
    return row.id;
  };

  const moveExpense = (
    current: Transaction,
    accountId: string,
    destinationAccountId?: string,
  ) =>
    Transaction.create(
      {
        workspaceId: current.workspaceId,
        accountId,
        destinationAccountId,
        categoryId: current.categoryId,
        title: current.title,
        amount: current.amount,
        date: current.date,
        status: current.status,
        type: destinationAccountId ? 'TRANSFER' : 'EXPENSE',
      },
      current.id,
    );

  it('restarts with the full ordered account set before converting an expense to a transfer', async () => {
    const ws = await seedWorkspace();
    const id = await seedExpense(ws);
    const source = await addAccount(ws);
    const destination = await addAccount(ws);
    statements.length = 0;
    const updated = await transactionRepo.updateWithBalanceEffect(
      id,
      (current) => moveExpense(current, source, destination),
      { actorId: ws.userId },
    );
    if (updated.isLeft()) throw updated.value;
    expect(
      statements.filter((query) =>
        /from "accounts".*order by .*for update/i.test(query),
      ),
    ).toHaveLength(2);
    expect((await accountRepo.findById(ws.accountId))?.balance).toBe(100_100n);
    expect((await accountRepo.findById(source))?.balance).toBe(99_900n);
    expect((await accountRepo.findById(destination))?.balance).toBe(100_100n);
  });

  it('restarts deletion when the expense moves while waiting for its original account', async () => {
    const ws = await seedWorkspace();
    const id = await seedExpense(ws);
    const target = await addAccount(ws);
    const context = { actorId: ws.userId };
    const [moved, deleted] = await withAccountContention(
      ws.accountId,
      () =>
        transactionRepo.updateWithBalanceEffect(
          id,
          (current) => moveExpense(current, target),
          context,
        ),
      () => transactionRepo.deleteWithBalanceEffect(id, context),
    );
    if (moved.isLeft()) throw moved.value;
    expect(deleted.value).toBe(true);
    expect(await transactionRepo.findUniqueById(id)).toBeNull();
    expect((await accountRepo.findById(ws.accountId))?.balance).toBe(100_100n);
    expect((await accountRepo.findById(target))?.balance).toBe(100_000n);
  });

  it('rejects a missing destination before applying any balance delta', async () => {
    const ws = await seedWorkspace();
    const id = await seedExpense(ws);
    const destination = randomUUID();
    const updated = await transactionRepo.updateWithBalanceEffect(
      id,
      (current) => moveExpense(current, ws.accountId, destination),
      { actorId: ws.userId },
    );
    expect(updated.value).toBeInstanceOf(AccountNotFoundError);
    expect((await accountRepo.findById(ws.accountId))?.balance).toBe(100_000n);
    expect((await transactionRepo.findUniqueById(id))?.type).toBe('EXPENSE');
  });

  it('skips the account lock when the expense no longer exists', async () => {
    const ws = await seedWorkspace();
    const id = randomUUID();
    statements.length = 0;
    const deleted = await transactionRepo.deleteWithBalanceEffect(id, {
      actorId: ws.userId,
    });
    expect(deleted.value).toBeInstanceOf(TransactionNotFoundError);
    expect(
      statements.filter((query) => /for update/i.test(query)),
    ).toHaveLength(0);
  });

  it('drops an abandoned transfer destination from the next lock set', async () => {
    const ws = await seedWorkspace();
    const id = await seedExpense(ws);
    const abandoned = await addAccount(ws);
    const destination = await addAccount(ws);
    const choices = [abandoned, destination];
    accountLocks.length = 0;
    const result = await transactionRepo.updateWithBalanceEffect(
      id,
      (current) =>
        moveExpense(current, ws.accountId, choices.shift() ?? destination),
      { actorId: ws.userId },
    );
    if (result.isLeft()) throw result.value;
    expect(result.value.destinationAccountId).toBe(destination);
    expect(accountLocks).toEqual([
      [ws.accountId],
      expect.arrayContaining([ws.accountId, abandoned]),
      expect.arrayContaining([ws.accountId, destination]),
    ]);
    expect(accountLocks[2]).toHaveLength(2);
    expect((await accountRepo.findById(abandoned))?.balance).toBe(100_000n);
  });

  it('stops after three changing account sets without applying a balance delta', async () => {
    const ws = await seedWorkspace();
    const id = await seedExpense(ws);
    const targets = [
      await addAccount(ws),
      await addAccount(ws),
      await addAccount(ws),
    ];
    const mutate = jest.fn((current: Transaction) =>
      moveExpense(current, targets.shift() ?? ws.accountId),
    );
    const updated = await transactionRepo.updateWithBalanceEffect(id, mutate, {
      actorId: ws.userId,
    });
    expect(mutate).toHaveBeenCalledTimes(3);
    expect(updated.value).toBeInstanceOf(TransactionAccountsChangedError);
    expect((await transactionRepo.findUniqueById(id))?.accountId).toBe(
      ws.accountId,
    );
    expect(
      await db
        .select()
        .from(schema.balanceMovements)
        .where(eq(schema.balanceMovements.workspaceId, ws.workspaceId)),
    ).toHaveLength(0);
  });

  it('attaches existing expense once without new debit and rejects second link', async () => {
    const { workspaceId, userId, accountId, supermercadoId } =
      await seedWorkspace();
    const existingTxId = randomUUID();
    await db.insert(schema.transactions).values({
      id: existingTxId,
      workspaceId,
      accountId,
      categoryId: supermercadoId,
      title: 'Mercado antigo',
      amount: 3_000,
      date: new Date('2026-01-10T15:00:00Z'),
      type: 'EXPENSE',
      status: 'COMPLETED',
      affectsBalance: true,
    });

    statements.length = 0;
    const first = await checkoutService.execute({
      workspaceId,
      sub: userId,
      clientCheckoutId: 'attach-1',
      monthKey: '2026-01',
      accountId,
      purchasedAt: '2026-01-10T12:00:00-03:00',
      totalPaidCents: 3_000,
      existingTransactionId: existingTxId,
      items: [{ name: 'Arroz', quantityMilli: 1000, unit: 'pct' }],
    });
    expect(first.isRight()).toBe(true);
    const transactionLock = statements.findIndex((query) =>
      /from "transactions".*for share/i.test(query),
    );
    const accountLock = statements.findIndex((query) =>
      /from "accounts".*for key share/i.test(query),
    );
    const tripWrite = statements.findIndex((query) =>
      /insert into "shopping_trips"/i.test(query),
    );
    expect(accountLock).toBeGreaterThanOrEqual(0);
    expect(accountLock).toBeLessThan(transactionLock);
    expect(transactionLock).toBeLessThan(tripWrite);

    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(100_000);

    const duplicateLink = await checkoutService.execute({
      workspaceId,
      sub: userId,
      clientCheckoutId: 'attach-2',
      monthKey: '2026-01',
      accountId,
      purchasedAt: '2026-01-10T12:00:00-03:00',
      totalPaidCents: 3_000,
      existingTransactionId: existingTxId,
      items: [{ name: 'Feijão', quantityMilli: 1000, unit: 'pct' }],
    });
    expect(duplicateLink.isLeft()).toBe(true);
    expect(duplicateLink.value).toBeInstanceOf(
      ShoppingTransactionAlreadyLinkedError,
    );
  });

  it('preserves last price and unit when null price is submitted and prevents productId cache poisoning', async () => {
    const { workspaceId, userId, accountId, childCategoryId } =
      await seedWorkspace();
    const otherProductId = randomUUID();
    await db.insert(schema.shoppingProducts).values({
      id: otherProductId,
      workspaceId,
      displayName: 'Café Tradicional',
      normalizedName: 'cafe tradicional',
      lastUnit: 'pct',
      lastUnitPriceCents: 1_800,
    });

    await checkoutService.execute({
      workspaceId,
      sub: userId,
      clientCheckoutId: 'unit-1',
      monthKey: '2025-11',
      accountId,
      purchasedAt: '2025-11-10T12:00:00-03:00',
      totalPaidCents: 1_500,
      items: [
        {
          name: 'Leite',
          categoryId: childCategoryId,
          quantityMilli: 1000,
          unit: 'L',
          unitPriceCents: 550,
        },
        {
          productId: otherProductId,
          name: 'Queijo Prato',
          quantityMilli: 1000,
          unit: 'kg',
          unitPriceCents: null,
        },
        {
          name: 'Queijo Prato',
          quantityMilli: 1000,
          unit: 'un',
          unitPriceCents: 1_200,
        },
      ],
    });

    await checkoutService.execute({
      workspaceId,
      sub: userId,
      clientCheckoutId: 'unit-2',
      monthKey: '2025-12',
      accountId,
      purchasedAt: '2025-12-10T12:00:00-03:00',
      totalPaidCents: 1_500,
      items: [
        {
          name: 'leite',
          quantityMilli: 1000,
          unit: 'cx',
          unitPriceCents: null,
        },
      ],
    });

    const [leite] = await shoppingRepo.searchProducts(workspaceId, 'leite', 10);
    expect(leite.lastUnit).toBe('L');
    expect(leite.lastUnitPriceCents).toBe(550);
    expect(leite.defaultCategoryId).toBe(childCategoryId);

    const [queijo] = await shoppingRepo.searchProducts(
      workspaceId,
      'queijo prato',
      10,
    );
    expect(queijo.id).not.toBe(otherProductId);
    expect(queijo.lastUnit).toBe('un');
    expect(queijo.lastUnitPriceCents).toBe(1_200);

    const missing = await shoppingRepo.findMissingProducts(
      workspaceId,
      '2026-02',
      ['2026-01', '2025-12', '2025-11'],
    );
    expect(missing.hasEnoughHistory).toBe(true);
    expect(missing.items).toHaveLength(1);
    expect(missing.items[0].productId).toBe(leite.id);
    expect(missing.items[0].monthsCount).toBe(2);

    await shoppingRepo.dismissMissingProduct(workspaceId, '2026-02', leite.id);
    const afterDismiss = await shoppingRepo.findMissingProducts(
      workspaceId,
      '2026-02',
      ['2026-01', '2025-12', '2025-11'],
    );
    expect(afterDismiss.items).toEqual([]);

    const history = await shoppingRepo.findProductHistory(
      workspaceId,
      leite.id,
      12,
    );
    expect(history.map((entry) => entry.monthKey)).toEqual([
      '2025-12',
      '2025-11',
    ]);
  });

  it('counts distinct months and excludes purchases and dismissals only for the requested month', async () => {
    const ws = await seedWorkspace();
    const buy = async (monthKey: string, names: string[]) => {
      const checkout = await checkoutService.execute({
        ...purchase(ws),
        monthKey,
        purchasedAt: `${monthKey}-15`,
        items: names.map((name) => line(name)),
        totalPaidCents: names.length * 100,
      });
      if (checkout.isLeft()) throw checkout.value;
    };
    const history = ['2025-12', '2025-11', '2025-10'];
    const missing = () =>
      shoppingRepo.findMissingProducts(ws.workspaceId, '2026-01', history);
    await buy('2025-10', ['Café', 'Óleo', 'Leite', 'Pão', 'Ovos', 'Ovos']);
    expect(await missing()).toEqual({ items: [], hasEnoughHistory: false });
    await buy('2025-11', ['Café', 'Óleo', 'Leite', 'Pão']);
    await buy('2025-12', ['Café', 'Óleo', 'Leite']);
    await buy('2026-01', ['Óleo', 'Óleo']);
    const [milk] = await shoppingRepo.searchProducts(
      ws.workspaceId,
      'leite',
      1,
    );
    const [bread] = await shoppingRepo.searchProducts(ws.workspaceId, 'pao', 1);
    await shoppingRepo.dismissMissingProduct(
      ws.workspaceId,
      '2026-01',
      milk.id,
    );
    await shoppingRepo.dismissMissingProduct(
      ws.workspaceId,
      '2025-12',
      bread.id,
    );
    const result = await missing();
    expect(result.hasEnoughHistory).toBe(true);
    expect(
      result.items.map(({ displayName, monthsCount }) => [
        displayName,
        monthsCount,
      ]),
    ).toEqual([
      ['Café', 3],
      ['Pão', 2],
    ]);
  });

  it('escapes LIKE wildcards and isolates reads across workspaces', async () => {
    const wsA = await seedWorkspace();
    const wsB = await seedWorkspace();

    await db.insert(schema.shoppingProducts).values([
      {
        workspaceId: wsA.workspaceId,
        displayName: 'Leite 100%_Integral\\A',
        normalizedName: 'leite 100%_integral\\a',
        lastUnit: 'L',
      },
      {
        workspaceId: wsA.workspaceId,
        displayName: 'Leite 1000XIntegralYA',
        normalizedName: 'leite 1000xintegralya',
        lastUnit: 'L',
      },
    ]);

    const pctMatch = await shoppingRepo.searchProducts(
      wsA.workspaceId,
      String.raw`100%_integral\a`,
      10,
    );
    expect(pctMatch).toHaveLength(1);
    expect(pctMatch[0].displayName).toBe('Leite 100%_Integral\\A');

    for (const literal of ['%', '_', String.raw`l\a`]) {
      expect(
        await shoppingRepo.searchProducts(wsA.workspaceId, literal, 10),
      ).toEqual(pctMatch);
    }

    const isolated = await shoppingRepo.searchProducts(
      wsB.workspaceId,
      'leite',
      10,
    );
    expect(isolated).toEqual([]);

    const tripB = await shoppingRepo.findTripByMonth(
      wsB.workspaceId,
      '2026-01',
    );
    expect(tripB).toBeNull();
  });

  it('rolls back account debit when shopping record persistence fails', async () => {
    const { workspaceId, userId, accountId, supermercadoId } =
      await seedWorkspace();
    const persistSpy = jest
      .spyOn(shoppingRepo, 'persistCheckoutRecord')
      .mockRejectedValueOnce(new ShoppingReferenceNotFoundError());

    const result = await checkoutService.execute({
      workspaceId,
      sub: userId,
      clientCheckoutId: 'rollback-1',
      monthKey: '2026-01',
      accountId,
      purchasedAt: '2026-01-12T12:00:00-03:00',
      totalPaidCents: 1_000,
      items: [
        {
          name: 'Item',
          categoryId: supermercadoId,
          quantityMilli: 1000,
          unit: 'un',
          unitPriceCents: 1_000,
        },
      ],
    });
    persistSpy.mockRestore();

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(ShoppingReferenceNotFoundError);

    const [account] = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    expect(account.balance).toBe(100_000);

    const txs = await db
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.workspaceId, workspaceId));
    expect(txs).toHaveLength(0);
  });

  it('maps FK violation 23503 to ShoppingReferenceNotFoundError', async () => {
    const { workspaceId, userId, accountId, supermercadoId } =
      await seedWorkspace();
    const missingCategoryId = randomUUID();
    const txId = randomUUID();
    await db.insert(schema.transactions).values({
      id: txId,
      workspaceId,
      accountId,
      categoryId: supermercadoId,
      title: 'Ref',
      amount: 1_000,
      date: new Date('2026-01-12T15:00:00Z'),
      type: 'EXPENSE',
      status: 'COMPLETED',
    });

    await expect(
      shoppingRepo.persistCheckoutRecord({
        workspaceId,
        monthKey: '2026-01',
        tripTitle: 'Mercado 2026-01',
        clientCheckoutId: 'fk-fail',
        payloadHash: 'hash',
        transactionId: txId,
        accountId,
        purchasedAt: new Date('2026-01-12T15:00:00Z'),
        itemsSumCents: 1_000,
        totalPaidCents: 1_000,
        adjustmentCents: 0,
        createdBy: userId,
        items: [
          {
            productId: null,
            name: 'Item',
            normalizedName: 'item',
            categoryId: missingCategoryId,
            explicitCategory: true,
            quantityMilli: 1000,
            unit: 'un',
            unitPriceCents: 1_000,
            lineTotalCents: 1_000,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ShoppingReferenceNotFoundError);
  });

  it('blocks deleting categories used in shopping items and cascades workspace/account/transaction deletes', async () => {
    const createCheckout = async (clientCheckoutId: string) => {
      const ws = await seedWorkspace();
      const result = await checkoutService.execute({
        workspaceId: ws.workspaceId,
        sub: ws.userId,
        clientCheckoutId,
        monthKey: '2026-01',
        accountId: ws.accountId,
        purchasedAt: '2026-01-15T12:00:00-03:00',
        totalPaidCents: 2_000,
        items: [
          {
            name: 'Biscoito',
            categoryId: ws.childCategoryId,
            quantityMilli: 1000,
            unit: 'pct',
            unitPriceCents: 2_000,
          },
        ],
      });
      if (result.isLeft()) throw result.value;
      return { ...ws, checkout: result.value };
    };

    const catCase = await createCheckout('del-cat');
    const deleteResult = await categoryRepo.deleteIfUnreferenced(
      catCase.childCategoryId,
      catCase.workspaceId,
    );
    expect(deleteResult).toEqual({
      deleted: false,
      references: {
        transactions: 0,
        allocations: 0,
        recurringRules: 0,
        children: 0,
        shoppingItems: 1,
      },
    });

    const txCase = await createCheckout('del-tx');
    await db
      .delete(schema.transactions)
      .where(eq(schema.transactions.id, txCase.checkout.transactionId));
    expect(
      await shoppingRepo.findCheckoutDetailById(
        txCase.workspaceId,
        txCase.checkout.id,
      ),
    ).toBeNull();

    const accCase = await createCheckout('del-acc');
    await db
      .delete(schema.accounts)
      .where(eq(schema.accounts.id, accCase.accountId));
    expect(
      await shoppingRepo.findCheckoutDetailById(
        accCase.workspaceId,
        accCase.checkout.id,
      ),
    ).toBeNull();

    const wsCase = await createCheckout('del-ws');
    await db
      .delete(schema.workspaces)
      .where(eq(schema.workspaces.id, wsCase.workspaceId));
    expect(
      await shoppingRepo.findTripByMonth(wsCase.workspaceId, '2026-01'),
    ).toBeNull();
  });
});
