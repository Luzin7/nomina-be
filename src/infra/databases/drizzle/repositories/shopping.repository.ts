import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import {
  ShoppingCheckoutAlreadyExistsError,
  ShoppingReferenceNotFoundError,
  ShoppingTransactionAlreadyLinkedError,
} from '@modules/shopping/errors';
import {
  ExistingTransactionRef,
  MissingShoppingProductsResult,
  PersistShoppingCheckoutInput,
  PersistShoppingItemInput,
  ShoppingCategoryRef,
  ShoppingCheckoutDetailRecord,
  ShoppingCheckoutSummaryRecord,
  ShoppingItemRecord,
  ShoppingProductHistoryEntry,
  ShoppingProductRecord,
  ShoppingRepository,
  ShoppingTripRecord,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import {
  SUPERMERCADO_CATEGORY_NAME,
  normalizeName,
} from '@modules/shopping/shopping';
import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
} from 'drizzle-orm';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CLIENT_CHECKOUT_CONSTRAINT = 'uq_shopping_checkouts_client';
const TRANSACTION_ID_CONSTRAINT = 'shopping_checkouts_transaction_id_unique';
const KNOWN_CONSTRAINTS = [
  CLIENT_CHECKOUT_CONSTRAINT,
  TRANSACTION_ID_CONSTRAINT,
] as const;
const MAX_ERROR_DEPTH = 10;

interface PostgresErrorLike {
  code?: unknown;
  constraint_name?: unknown;
  constraint?: unknown;
  message?: unknown;
  cause?: unknown;
}

interface ProductUpsertTarget {
  key: string;
  item: PersistShoppingItemInput;
}

interface ProductUpdateInput {
  purchasedAt: Date;
  item: PersistShoppingItemInput;
}

interface UpsertProductInput {
  workspaceId: string;
  purchasedAt: Date;
  item: PersistShoppingItemInput;
}

function escapeLike(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_');
}

function constraintFromCandidate(candidate: PostgresErrorLike): string | null {
  if (typeof candidate.constraint_name === 'string') {
    return candidate.constraint_name;
  }
  if (typeof candidate.constraint === 'string') {
    return candidate.constraint;
  }
  if (typeof candidate.message !== 'string') return null;

  return (
    KNOWN_CONSTRAINTS.find((name) =>
      candidate.message!.toString().includes(name),
    ) ?? null
  );
}

function sqlErrorInfoOf(error: unknown): {
  sqlState: string | null;
  constraint: string | null;
} {
  const visited = new Set<object>();
  let current: unknown = error;
  let sqlState: string | null = null;
  let constraint: string | null = null;

  while (
    typeof current === 'object' &&
    current !== null &&
    !visited.has(current) &&
    visited.size < MAX_ERROR_DEPTH
  ) {
    visited.add(current);
    const candidate = current as PostgresErrorLike;
    if (typeof candidate.code === 'string') sqlState ??= candidate.code;
    constraint ??= constraintFromCandidate(candidate);
    current = candidate.cause;
  }

  return { sqlState, constraint };
}

function mapPersistenceError(error: unknown): never {
  const { sqlState, constraint } = sqlErrorInfoOf(error);
  if (
    sqlState === UNIQUE_VIOLATION &&
    constraint === CLIENT_CHECKOUT_CONSTRAINT
  ) {
    throw new ShoppingCheckoutAlreadyExistsError();
  }
  if (
    sqlState === UNIQUE_VIOLATION &&
    constraint === TRANSACTION_ID_CONSTRAINT
  ) {
    throw new ShoppingTransactionAlreadyLinkedError();
  }
  if (sqlState === FOREIGN_KEY_VIOLATION) {
    throw new ShoppingReferenceNotFoundError();
  }
  throw error;
}

function targetKeyOf(item: PersistShoppingItemInput): string {
  return item.productId
    ? `id:${item.productId}`
    : `name:${item.normalizedName}`;
}

function mergeTargetItem(
  existing: PersistShoppingItemInput,
  next: PersistShoppingItemInput,
): PersistShoppingItemInput {
  const useNextPrice = next.unitPriceCents !== null;
  const useNextCategory = !existing.explicitCategory && next.explicitCategory;

  return {
    ...existing,
    unit: useNextPrice ? next.unit : existing.unit,
    unitPriceCents: useNextPrice
      ? next.unitPriceCents
      : existing.unitPriceCents,
    categoryId: useNextCategory ? next.categoryId : existing.categoryId,
    explicitCategory: existing.explicitCategory || next.explicitCategory,
  };
}

function buildSortedProductTargets(
  items: PersistShoppingItemInput[],
): ProductUpsertTarget[] {
  const byKey = new Map<string, PersistShoppingItemInput>();

  for (const item of items) {
    const key = targetKeyOf(item);
    const previous = byKey.get(key);
    byKey.set(key, previous ? mergeTargetItem(previous, item) : item);
  }

  return [...byKey.entries()]
    .map(([key, item]) => ({ key, item }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

function buildProductUpdateSet({ purchasedAt, item }: ProductUpdateInput) {
  const purchasedAtSql = sql`${purchasedAt.toISOString()}::timestamptz`;
  const isNotOlder = sql`${schema.shoppingProducts.lastPurchasedAt} IS NULL OR ${purchasedAtSql} >= ${schema.shoppingProducts.lastPurchasedAt}`;
  const defaultCategoryId = item.explicitCategory ? item.categoryId : null;
  const hasPrice = item.unitPriceCents !== null;

  return {
    lastUnit: hasPrice
      ? sql`CASE WHEN ${isNotOlder} THEN ${item.unit}::text ELSE ${schema.shoppingProducts.lastUnit} END`
      : schema.shoppingProducts.lastUnit,
    lastUnitPriceCents: hasPrice
      ? sql`CASE WHEN ${isNotOlder} THEN ${item.unitPriceCents}::bigint ELSE ${schema.shoppingProducts.lastUnitPriceCents} END`
      : schema.shoppingProducts.lastUnitPriceCents,
    defaultCategoryId:
      defaultCategoryId !== null
        ? sql`CASE WHEN ${isNotOlder} THEN ${defaultCategoryId}::text ELSE ${schema.shoppingProducts.defaultCategoryId} END`
        : schema.shoppingProducts.defaultCategoryId,
    lastPurchasedAt: sql`GREATEST(COALESCE(${schema.shoppingProducts.lastPurchasedAt}, ${purchasedAtSql}), ${purchasedAtSql})`,
    updatedAt: new Date(),
  };
}

function toItemRecord(
  row: typeof schema.shoppingItems.$inferSelect,
): ShoppingItemRecord {
  return {
    id: row.id,
    checkoutId: row.checkoutId,
    productId: row.productId,
    nameSnapshot: row.nameSnapshot,
    categoryIdSnapshot: row.categoryIdSnapshot,
    quantityMilli: row.quantityMilli,
    unit: row.unit,
    unitPriceCents: row.unitPriceCents,
    lineTotalCents: row.lineTotalCents,
    createdAt: row.createdAt,
  };
}

function toCheckoutDetail(
  checkout: typeof schema.shoppingCheckouts.$inferSelect,
  items: (typeof schema.shoppingItems.$inferSelect)[],
): ShoppingCheckoutDetailRecord {
  return {
    id: checkout.id,
    workspaceId: checkout.workspaceId,
    tripId: checkout.tripId,
    clientCheckoutId: checkout.clientCheckoutId,
    payloadHash: checkout.payloadHash,
    transactionId: checkout.transactionId,
    accountId: checkout.accountId,
    purchasedAt: checkout.purchasedAt,
    itemsSumCents: checkout.itemsSumCents,
    totalPaidCents: checkout.totalPaidCents,
    adjustmentCents: checkout.adjustmentCents,
    createdBy: checkout.createdBy,
    createdAt: checkout.createdAt,
    items: items.map(toItemRecord),
  };
}

@Injectable()
export class ShoppingRepositoryImplementation implements ShoppingRepository {
  constructor(private readonly drizzle: DrizzleService) {}

  async findTripByMonth(
    workspaceId: string,
    monthKey: string,
  ): Promise<ShoppingTripRecord | null> {
    const [trip] = await this.drizzle.db
      .select()
      .from(schema.shoppingTrips)
      .where(
        and(
          eq(schema.shoppingTrips.workspaceId, workspaceId),
          eq(schema.shoppingTrips.monthKey, monthKey),
        ),
      )
      .limit(1);

    return trip ?? null;
  }

  async findCheckoutsByTrip(
    workspaceId: string,
    tripId: string,
  ): Promise<ShoppingCheckoutSummaryRecord[]> {
    return this.drizzle.db
      .select({
        id: schema.shoppingCheckouts.id,
        tripId: schema.shoppingCheckouts.tripId,
        clientCheckoutId: schema.shoppingCheckouts.clientCheckoutId,
        transactionId: schema.shoppingCheckouts.transactionId,
        accountId: schema.shoppingCheckouts.accountId,
        purchasedAt: schema.shoppingCheckouts.purchasedAt,
        itemsSumCents: schema.shoppingCheckouts.itemsSumCents,
        totalPaidCents: schema.shoppingCheckouts.totalPaidCents,
        adjustmentCents: schema.shoppingCheckouts.adjustmentCents,
        createdBy: schema.shoppingCheckouts.createdBy,
        createdAt: schema.shoppingCheckouts.createdAt,
        itemCount: count(schema.shoppingItems.id).mapWith(Number),
      })
      .from(schema.shoppingCheckouts)
      .leftJoin(
        schema.shoppingItems,
        eq(schema.shoppingItems.checkoutId, schema.shoppingCheckouts.id),
      )
      .where(
        and(
          eq(schema.shoppingCheckouts.workspaceId, workspaceId),
          eq(schema.shoppingCheckouts.tripId, tripId),
        ),
      )
      .groupBy(schema.shoppingCheckouts.id)
      .orderBy(
        desc(schema.shoppingCheckouts.purchasedAt),
        desc(schema.shoppingCheckouts.createdAt),
      );
  }

  async findCheckoutByClientId(
    workspaceId: string,
    clientCheckoutId: string,
  ): Promise<ShoppingCheckoutDetailRecord | null> {
    const [checkout] = await this.drizzle.db
      .select()
      .from(schema.shoppingCheckouts)
      .where(
        and(
          eq(schema.shoppingCheckouts.workspaceId, workspaceId),
          eq(schema.shoppingCheckouts.clientCheckoutId, clientCheckoutId),
        ),
      )
      .limit(1);

    if (!checkout) return null;
    return this.loadCheckoutItems(checkout);
  }

  async findCheckoutDetailById(
    workspaceId: string,
    checkoutId: string,
  ): Promise<ShoppingCheckoutDetailRecord | null> {
    const [checkout] = await this.drizzle.db
      .select()
      .from(schema.shoppingCheckouts)
      .where(
        and(
          eq(schema.shoppingCheckouts.workspaceId, workspaceId),
          eq(schema.shoppingCheckouts.id, checkoutId),
        ),
      )
      .limit(1);

    if (!checkout) return null;
    return this.loadCheckoutItems(checkout);
  }

  async findCheckoutByTransactionId(
    workspaceId: string,
    transactionId: string,
  ): Promise<ShoppingCheckoutDetailRecord | null> {
    const [checkout] = await this.drizzle.db
      .select()
      .from(schema.shoppingCheckouts)
      .where(
        and(
          eq(schema.shoppingCheckouts.workspaceId, workspaceId),
          eq(schema.shoppingCheckouts.transactionId, transactionId),
        ),
      )
      .limit(1);

    if (!checkout) return null;
    return this.loadCheckoutItems(checkout);
  }

  async searchProducts(
    workspaceId: string,
    query: string,
    limit: number,
  ): Promise<ShoppingProductRecord[]> {
    const normalized = normalizeName(query);
    const pattern = `%${escapeLike(normalized)}%`;
    const filter = normalized
      ? and(
          eq(schema.shoppingProducts.workspaceId, workspaceId),
          sql`${schema.shoppingProducts.normalizedName} ILIKE ${pattern} ESCAPE '\\'`,
        )
      : eq(schema.shoppingProducts.workspaceId, workspaceId);

    return this.drizzle.withStatementTimeout((db) =>
      db
        .select()
        .from(schema.shoppingProducts)
        .where(filter)
        .orderBy(
          sql`${schema.shoppingProducts.lastPurchasedAt} DESC NULLS LAST`,
          asc(schema.shoppingProducts.displayName),
        )
        .limit(limit),
    );
  }

  async findProductById(
    workspaceId: string,
    productId: string,
  ): Promise<ShoppingProductRecord | null> {
    const [product] = await this.drizzle.db
      .select()
      .from(schema.shoppingProducts)
      .where(
        and(
          eq(schema.shoppingProducts.workspaceId, workspaceId),
          eq(schema.shoppingProducts.id, productId),
        ),
      )
      .limit(1);

    return product ?? null;
  }

  async findProductsByIds(
    workspaceId: string,
    productIds: string[],
  ): Promise<ShoppingProductRecord[]> {
    if (productIds.length === 0) return [];

    return this.drizzle.db
      .select()
      .from(schema.shoppingProducts)
      .where(
        and(
          eq(schema.shoppingProducts.workspaceId, workspaceId),
          inArray(schema.shoppingProducts.id, productIds),
        ),
      );
  }

  async findProductHistory(
    workspaceId: string,
    productId: string,
    limit: number,
  ): Promise<ShoppingProductHistoryEntry[]> {
    return this.drizzle.db
      .select({
        itemId: schema.shoppingItems.id,
        checkoutId: schema.shoppingCheckouts.id,
        transactionId: schema.shoppingCheckouts.transactionId,
        monthKey: schema.shoppingTrips.monthKey,
        purchasedAt: schema.shoppingCheckouts.purchasedAt,
        quantityMilli: schema.shoppingItems.quantityMilli,
        unit: schema.shoppingItems.unit,
        unitPriceCents: schema.shoppingItems.unitPriceCents,
        lineTotalCents: schema.shoppingItems.lineTotalCents,
      })
      .from(schema.shoppingItems)
      .innerJoin(
        schema.shoppingCheckouts,
        eq(schema.shoppingCheckouts.id, schema.shoppingItems.checkoutId),
      )
      .innerJoin(
        schema.shoppingTrips,
        eq(schema.shoppingTrips.id, schema.shoppingCheckouts.tripId),
      )
      .where(
        and(
          eq(schema.shoppingItems.workspaceId, workspaceId),
          eq(schema.shoppingItems.productId, productId),
        ),
      )
      .orderBy(
        desc(schema.shoppingCheckouts.purchasedAt),
        desc(schema.shoppingItems.createdAt),
      )
      .limit(limit);
  }

  async findMissingProducts(
    workspaceId: string,
    monthKey: string,
    previousMonthKeys: string[],
  ): Promise<MissingShoppingProductsResult> {
    if (previousMonthKeys.length === 0) {
      return { items: [], hasEnoughHistory: false };
    }

    return this.drizzle.withStatementTimeout(async (db) => {
      const [historyRow] = await db
        .select({
          monthsWithCheckouts: sql<number>`count(distinct ${schema.shoppingTrips.monthKey})::int`,
        })
        .from(schema.shoppingCheckouts)
        .innerJoin(
          schema.shoppingTrips,
          eq(schema.shoppingTrips.id, schema.shoppingCheckouts.tripId),
        )
        .where(
          and(
            eq(schema.shoppingCheckouts.workspaceId, workspaceId),
            inArray(schema.shoppingTrips.monthKey, previousMonthKeys),
          ),
        );

      const hasEnoughHistory = (historyRow?.monthsWithCheckouts ?? 0) >= 2;
      if (!hasEnoughHistory) return { items: [], hasEnoughHistory: false };

      const items = await db
        .select({
          productId: schema.shoppingProducts.id,
          displayName: schema.shoppingProducts.displayName,
          defaultCategoryId: schema.shoppingProducts.defaultCategoryId,
          lastUnit: schema.shoppingProducts.lastUnit,
          lastUnitPriceCents: schema.shoppingProducts.lastUnitPriceCents,
          lastPurchasedAt: schema.shoppingProducts.lastPurchasedAt,
          monthsCount: sql<number>`count(distinct ${schema.shoppingTrips.monthKey})::int`,
        })
        .from(schema.shoppingProducts)
        .innerJoin(
          schema.shoppingItems,
          and(
            eq(schema.shoppingItems.productId, schema.shoppingProducts.id),
            eq(schema.shoppingItems.workspaceId, workspaceId),
          ),
        )
        .innerJoin(
          schema.shoppingCheckouts,
          eq(schema.shoppingCheckouts.id, schema.shoppingItems.checkoutId),
        )
        .innerJoin(
          schema.shoppingTrips,
          eq(schema.shoppingTrips.id, schema.shoppingCheckouts.tripId),
        )
        .where(
          and(
            eq(schema.shoppingProducts.workspaceId, workspaceId),
            inArray(schema.shoppingTrips.monthKey, previousMonthKeys),
            sql`NOT EXISTS (
              SELECT 1
              FROM shopping_items si
              INNER JOIN shopping_checkouts sc ON sc.id = si.checkout_id
              INNER JOIN shopping_trips st ON st.id = sc.trip_id
              WHERE si.workspace_id = ${workspaceId}
                AND si.product_id = ${schema.shoppingProducts.id}
                AND st.month_key = ${monthKey}
            )`,
            sql`NOT EXISTS (
              SELECT 1
              FROM shopping_missing_dismissals smd
              WHERE smd.workspace_id = ${workspaceId}
                AND smd.month_key = ${monthKey}
                AND smd.product_id = ${schema.shoppingProducts.id}
            )`,
          ),
        )
        .groupBy(schema.shoppingProducts.id)
        .having(sql`count(distinct ${schema.shoppingTrips.monthKey}) >= 2`)
        .orderBy(
          desc(sql`count(distinct ${schema.shoppingTrips.monthKey})`),
          sql`${schema.shoppingProducts.lastPurchasedAt} DESC NULLS LAST`,
          asc(schema.shoppingProducts.displayName),
        );

      return { items, hasEnoughHistory: true };
    });
  }

  async dismissMissingProduct(
    workspaceId: string,
    monthKey: string,
    productId: string,
  ): Promise<void> {
    await this.drizzle.db
      .insert(schema.shoppingMissingDismissals)
      .values({ workspaceId, monthKey, productId })
      .onConflictDoNothing({
        target: [
          schema.shoppingMissingDismissals.workspaceId,
          schema.shoppingMissingDismissals.monthKey,
          schema.shoppingMissingDismissals.productId,
        ],
      });
  }

  async findRootSupermercadoCategory(
    workspaceId: string,
  ): Promise<ShoppingCategoryRef | null> {
    const [category] = await this.drizzle.db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        workspaceId: schema.categories.workspaceId,
        parentId: schema.categories.parentId,
      })
      .from(schema.categories)
      .where(
        and(
          eq(schema.categories.workspaceId, workspaceId),
          eq(schema.categories.name, SUPERMERCADO_CATEGORY_NAME),
          eq(schema.categories.type, 'EXPENSE'),
          isNull(schema.categories.parentId),
        ),
      )
      .limit(1);

    return category ?? null;
  }

  async findCategoriesByIds(
    workspaceId: string,
    categoryIds: string[],
  ): Promise<ShoppingCategoryRef[]> {
    if (categoryIds.length === 0) return [];

    return this.drizzle.db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        workspaceId: schema.categories.workspaceId,
        parentId: schema.categories.parentId,
      })
      .from(schema.categories)
      .where(
        and(
          inArray(schema.categories.id, categoryIds),
          or(
            eq(schema.categories.workspaceId, workspaceId),
            isNull(schema.categories.workspaceId),
          ),
        ),
      );
  }

  async findExistingTransactionForAttach(
    workspaceId: string,
    transactionId: string,
  ): Promise<ExistingTransactionRef | null> {
    const [transaction] = await this.drizzle.db
      .select({
        id: schema.transactions.id,
        workspaceId: schema.transactions.workspaceId,
        accountId: schema.transactions.accountId,
        type: schema.transactions.type,
        status: schema.transactions.status,
        affectsBalance: schema.transactions.affectsBalance,
        amount: schema.transactions.amount,
      })
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.id, transactionId),
          eq(schema.transactions.workspaceId, workspaceId),
        ),
      )
      .for('share')
      .limit(1);

    return transaction
      ? { ...transaction, amount: BigInt(transaction.amount) }
      : null;
  }

  async runCheckoutTransaction<Result>(
    work: () => Promise<Result>,
  ): Promise<Result> {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '3s'`);
      await tx.execute(sql`set local statement_timeout = '15s'`);
      return this.drizzle.runWithin(tx, work);
    });
  }

  async persistCheckoutRecord(
    input: PersistShoppingCheckoutInput,
  ): Promise<ShoppingCheckoutDetailRecord> {
    try {
      const trip = await this.upsertTrip(input);
      const checkout = await this.insertCheckout(trip.id, input);
      const productIdsByKey = await this.upsertProductsInOrder(
        input.workspaceId,
        input.purchasedAt,
        input.items,
      );
      const itemRows = input.items.map((item) => ({
        workspaceId: input.workspaceId,
        checkoutId: checkout.id,
        productId: productIdsByKey.get(targetKeyOf(item)) ?? null,
        nameSnapshot: item.name,
        categoryIdSnapshot: item.categoryId,
        quantityMilli: item.quantityMilli,
        unit: item.unit,
        unitPriceCents: item.unitPriceCents,
        lineTotalCents: item.lineTotalCents,
      }));
      const insertedItems = await this.drizzle.db
        .insert(schema.shoppingItems)
        .values(itemRows)
        .returning();

      return toCheckoutDetail(checkout, insertedItems);
    } catch (error) {
      mapPersistenceError(error);
    }
  }

  private async upsertTrip(input: PersistShoppingCheckoutInput) {
    const [trip] = await this.drizzle.db
      .insert(schema.shoppingTrips)
      .values({
        workspaceId: input.workspaceId,
        monthKey: input.monthKey,
        title: input.tripTitle,
        status: 'OPEN',
        createdBy: input.createdBy,
      })
      .onConflictDoUpdate({
        target: [
          schema.shoppingTrips.workspaceId,
          schema.shoppingTrips.monthKey,
        ],
        set: { updatedAt: new Date() },
      })
      .returning();

    return trip;
  }

  private async insertCheckout(
    tripId: string,
    input: PersistShoppingCheckoutInput,
  ) {
    const [checkout] = await this.drizzle.db
      .insert(schema.shoppingCheckouts)
      .values({
        workspaceId: input.workspaceId,
        tripId,
        clientCheckoutId: input.clientCheckoutId,
        payloadHash: input.payloadHash,
        transactionId: input.transactionId,
        accountId: input.accountId,
        purchasedAt: input.purchasedAt,
        itemsSumCents: input.itemsSumCents,
        totalPaidCents: input.totalPaidCents,
        adjustmentCents: input.adjustmentCents,
        createdBy: input.createdBy,
      })
      .returning();

    return checkout;
  }

  private async upsertProductsInOrder(
    workspaceId: string,
    purchasedAt: Date,
    items: PersistShoppingItemInput[],
  ): Promise<Map<string, string>> {
    const targets = buildSortedProductTargets(items);
    const productIdsByKey = new Map<string, string>();

    for (const target of targets) {
      const productId = await this.upsertProduct({
        workspaceId,
        purchasedAt,
        item: target.item,
      });
      productIdsByKey.set(target.key, productId);
    }

    return productIdsByKey;
  }

  private async upsertProduct({
    workspaceId,
    purchasedAt,
    item,
  }: UpsertProductInput): Promise<string> {
    if (item.productId) {
      const updated = await this.updateExistingProduct({
        workspaceId,
        purchasedAt,
        item,
      });
      if (!updated) throw new ShoppingReferenceNotFoundError();
      return item.productId;
    }

    const defaultCategoryId = item.explicitCategory ? item.categoryId : null;
    const [product] = await this.drizzle.db
      .insert(schema.shoppingProducts)
      .values({
        workspaceId,
        normalizedName: item.normalizedName,
        displayName: item.name,
        defaultCategoryId,
        lastUnit: item.unit,
        lastUnitPriceCents: item.unitPriceCents,
        lastPurchasedAt: purchasedAt,
      })
      .onConflictDoUpdate({
        target: [
          schema.shoppingProducts.workspaceId,
          schema.shoppingProducts.normalizedName,
        ],
        set: buildProductUpdateSet({ purchasedAt, item }),
      })
      .returning({ id: schema.shoppingProducts.id });

    return product.id;
  }

  private async updateExistingProduct({
    workspaceId,
    purchasedAt,
    item,
  }: UpsertProductInput): Promise<boolean> {
    if (!item.productId) return false;

    const updated = await this.drizzle.db
      .update(schema.shoppingProducts)
      .set(buildProductUpdateSet({ purchasedAt, item }))
      .where(
        and(
          eq(schema.shoppingProducts.id, item.productId),
          eq(schema.shoppingProducts.workspaceId, workspaceId),
        ),
      )
      .returning({ id: schema.shoppingProducts.id });

    return updated.length > 0;
  }

  private async loadCheckoutItems(
    checkout: typeof schema.shoppingCheckouts.$inferSelect,
  ): Promise<ShoppingCheckoutDetailRecord> {
    const items = await this.drizzle.db
      .select()
      .from(schema.shoppingItems)
      .where(eq(schema.shoppingItems.checkoutId, checkout.id))
      .orderBy(
        asc(schema.shoppingItems.createdAt),
        asc(schema.shoppingItems.id),
      );

    return toCheckoutDetail(checkout, items);
  }
}
