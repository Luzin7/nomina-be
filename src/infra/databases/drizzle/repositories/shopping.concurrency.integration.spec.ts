import { randomUUID } from 'node:crypto';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { AccountRepositoryImplementation } from '@infra/databases/drizzle/repositories/account.repository';
import { CategoryRepositoryImplementation } from '@infra/databases/drizzle/repositories/category.repository';
import { ShoppingRepositoryImplementation } from '@infra/databases/drizzle/repositories/shopping.repository';
import { TransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/transaction.repository';
import {
  ShoppingCheckoutConflictError,
  ShoppingReferenceNotFoundError,
  ShoppingTransactionAlreadyLinkedError,
} from '@modules/shopping/errors';
import { CreateShoppingCheckoutService } from '@modules/shopping/services/create-shopping-checkout.service';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import postgres from 'postgres';
import * as schema from '../schema';

jest.setTimeout(90000);

describe('shopping persistence and concurrency', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let shoppingRepo: ShoppingRepositoryImplementation;
  let categoryRepo: CategoryRepositoryImplementation;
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
      onnotice: () => undefined,
    });
    db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    const drizzleService = new DrizzleService(db);
    shoppingRepo = new ShoppingRepositoryImplementation(drizzleService);
    categoryRepo = new CategoryRepositoryImplementation(drizzleService);
    const accountRepo = new AccountRepositoryImplementation(drizzleService);
    const transactionRepo = new TransactionRepositoryImplementation(
      drizzleService,
    );
    const timezoneService = {
      execute: async () => 'America/Recife',
    } as unknown as GetWorkspaceTimezoneService;
    const cache = {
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
    } as unknown as CacheProvider;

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
      '100%_integral\\a',
      10,
    );
    expect(pctMatch).toHaveLength(1);
    expect(pctMatch[0].displayName).toBe('Leite 100%_Integral\\A');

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
