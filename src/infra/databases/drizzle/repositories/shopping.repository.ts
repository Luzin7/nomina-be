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

type ProductTargets = Map<string, PersistShoppingItemInput>;

const products = schema.shoppingProducts;
const productIdentity = {
  id: products.id,
  normalizedName: products.normalizedName,
};

function escapeLike(value: string): string {
  return value.replaceAll(/[\\%_]/g, String.raw`\$&`);
}

function constraintFromCandidate(candidate: PostgresErrorLike): string | null {
  if (typeof candidate.constraint_name === 'string') {
    return candidate.constraint_name;
  }
  if (typeof candidate.constraint === 'string') {
    return candidate.constraint;
  }
  const message = candidate.message;
  if (typeof message !== 'string') return null;
  return KNOWN_CONSTRAINTS.find((name) => message.includes(name)) ?? null;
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

function mergeTargetItem(
  existing: PersistShoppingItemInput,
  next: PersistShoppingItemInput,
): PersistShoppingItemInput {
  const useNextPrice = next.unitPriceCents !== null;
  const namedOverride = existing.productId !== null && next.productId === null;
  const useNextCategory =
    next.explicitCategory && (namedOverride || !existing.explicitCategory);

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

function compareProductKeys(left: string, right: string) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function groupProducts(items: PersistShoppingItemInput[]) {
  const byId: ProductTargets = new Map();
  const byName: ProductTargets = new Map();
  for (const item of items) {
    const group = item.productId === null ? byName : byId;
    const key = item.productId ?? item.normalizedName;
    const previous = group.get(key);
    group.set(key, previous ? mergeTargetItem(previous, item) : item);
  }
  return { byId, byName };
}

function requiredProductId(ids: Map<string, string>, name: string): string {
  const id = ids.get(name);
  if (id === undefined) throw new ShoppingReferenceNotFoundError();
  return id;
}

function productUpdateRow([id, item]: [string, PersistShoppingItemInput]) {
  const categoryId = item.explicitCategory ? item.categoryId : null;
  const unit = item.unitPriceCents === null ? null : item.unit;
  return sql`(${id}::text, ${categoryId}::text, ${unit}::text, ${item.unitPriceCents}::bigint)`;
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

      const purchased = db
        .selectDistinct({ productId: schema.shoppingItems.productId })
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
            eq(schema.shoppingTrips.workspaceId, workspaceId),
            eq(schema.shoppingTrips.monthKey, monthKey),
          ),
        )
        .as('purchased');
      const dismissals = schema.shoppingMissingDismissals;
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
        .leftJoin(purchased, eq(purchased.productId, products.id))
        .leftJoin(
          dismissals,
          and(
            eq(dismissals.workspaceId, workspaceId),
            eq(dismissals.monthKey, monthKey),
            eq(dismissals.productId, products.id),
          ),
        )
        .where(
          and(
            eq(products.workspaceId, workspaceId),
            inArray(schema.shoppingTrips.monthKey, previousMonthKeys),
            isNull(purchased.productId),
            isNull(dismissals.productId),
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
          eq(schema.categories.isHidden, false),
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
    accountId: string,
    transactionId: string,
  ): Promise<ExistingTransactionRef | null> {
    const [account] = await this.drizzle.db
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(
        and(
          eq(schema.accounts.workspaceId, workspaceId),
          eq(schema.accounts.id, accountId),
        ),
      )
      .for('key share');
    if (account === undefined) return null;

    const [transaction] = await this.drizzle.db
      .select({
        id: schema.transactions.id,
        workspaceId: schema.transactions.workspaceId,
        accountId: schema.transactions.accountId,
        type: schema.transactions.type,
        status: schema.transactions.status,
        affectsBalance: schema.transactions.affectsBalance,
        amount: schema.transactions.amount,
        date: schema.transactions.date,
      })
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.id, transactionId),
          eq(schema.transactions.accountId, accountId),
          eq(schema.transactions.workspaceId, workspaceId),
        ),
      )
      .for('share')
      .limit(1);
    if (transaction === undefined) return null;

    return { ...transaction, amount: BigInt(transaction.amount) };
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
      const idsByName = await this.resolveProducts(input);
      const itemRows = input.items.map((item) => ({
        workspaceId: input.workspaceId,
        checkoutId: checkout.id,
        productId:
          item.productId ?? requiredProductId(idsByName, item.normalizedName),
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

  private async resolveProducts(input: PersistShoppingCheckoutInput) {
    const { byId, byName } = groupProducts(input.items);
    const { workspaceId, purchasedAt } = input;
    await this.validateProductIds(
      workspaceId,
      [...byId.keys()].sort(compareProductKeys),
    );

    const idsByName = await this.resolveProductNames(input, byName);
    for (const [name, item] of byName) {
      const id = requiredProductId(idsByName, name);
      const previous = byId.get(id);
      byId.set(id, previous ? mergeTargetItem(previous, item) : item);
    }
    await this.updateProducts(workspaceId, purchasedAt, byId);
    return idsByName;
  }

  private async resolveProductNames(
    input: PersistShoppingCheckoutInput,
    byName: ProductTargets,
  ) {
    const { workspaceId } = input;
    const names = [...byName.keys()].sort(compareProductKeys);
    const idsByName = await this.findProductIdsByName(workspaceId, names);
    const missing = names.filter((name) => idsByName.get(name) === undefined);
    const inserted = await this.insertProducts(input, missing, byName);
    for (const product of inserted) {
      idsByName.set(product.normalizedName, product.id);
      byName.delete(product.normalizedName);
    }
    if (inserted.length < missing.length) {
      const conflicts = missing.filter((name) => byName.has(name));
      const concurrent = await this.findProductIdsByName(
        workspaceId,
        conflicts,
      );
      for (const [name, id] of concurrent) idsByName.set(name, id);
    }

    return idsByName;
  }

  private async validateProductIds(workspaceId: string, ids: string[]) {
    if (ids.length === 0) return;
    const rows = await this.drizzle.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(eq(products.workspaceId, workspaceId), inArray(products.id, ids)),
      )
      .orderBy(asc(products.id));
    if (rows.length !== ids.length) throw new ShoppingReferenceNotFoundError();
  }

  private async findProductIdsByName(workspaceId: string, names: string[]) {
    if (names.length === 0) return new Map<string, string>();
    const rows = await this.drizzle.db
      .select(productIdentity)
      .from(products)
      .where(
        and(
          eq(products.workspaceId, workspaceId),
          inArray(products.normalizedName, names),
        ),
      )
      .orderBy(asc(products.normalizedName));
    return new Map(rows.map((row) => [row.normalizedName, row.id]));
  }

  private insertProducts(
    input: PersistShoppingCheckoutInput,
    names: string[],
    byName: ProductTargets,
  ) {
    if (names.length === 0) return Promise.resolve([]);
    const rows = names.map((normalizedName) => {
      const item = byName.get(normalizedName);
      if (item === undefined) throw new ShoppingReferenceNotFoundError();
      return {
        workspaceId: input.workspaceId,
        normalizedName,
        displayName: item.name,
        defaultCategoryId: item.explicitCategory ? item.categoryId : null,
        lastUnit: item.unit,
        lastUnitPriceCents: item.unitPriceCents,
        lastPurchasedAt: input.purchasedAt,
      };
    });
    return this.drizzle.db
      .insert(products)
      .values(rows)
      .onConflictDoNothing({
        target: [products.workspaceId, products.normalizedName],
      })
      .returning(productIdentity);
  }

  private async updateProducts(
    workspaceId: string,
    purchasedAt: Date,
    targets: ProductTargets,
  ) {
    if (targets.size === 0) return;
    const locked = await this.drizzle.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.workspaceId, workspaceId),
          inArray(products.id, [...targets.keys()]),
        ),
      )
      .orderBy(asc(products.id))
      .for('no key update');
    if (locked.length !== targets.size) {
      throw new ShoppingReferenceNotFoundError();
    }

    const rows = sql.join([...targets].map(productUpdateRow), sql`, `);
    const purchased = sql`${purchasedAt.toISOString()}::timestamptz`;
    await this.drizzle.db.execute(sql`
      UPDATE ${products} AS p
      SET last_unit = COALESCE(v.unit, p.last_unit),
          last_unit_price_cents = COALESCE(v.price, p.last_unit_price_cents),
          default_category_id = COALESCE(v.category_id, p.default_category_id),
          last_purchased_at = ${purchased},
          updated_at = now()
      FROM (VALUES ${rows}) AS v(id, category_id, unit, price)
      WHERE p.workspace_id = ${workspaceId} AND p.id = v.id
        AND (p.last_purchased_at IS NULL OR p.last_purchased_at <= ${purchased})
    `);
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
