import type { ShoppingUnit } from '@modules/shopping/shopping';

export type ShoppingTripStatus = 'OPEN' | 'CLOSED';

export interface ShoppingTripRecord {
  id: string;
  workspaceId: string;
  monthKey: string;
  title: string;
  status: ShoppingTripStatus;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShoppingCheckoutSummaryRecord {
  id: string;
  tripId: string;
  clientCheckoutId: string;
  transactionId: string;
  accountId: string;
  purchasedAt: Date;
  itemsSumCents: number;
  totalPaidCents: number;
  adjustmentCents: number;
  itemCount: number;
  createdBy: string | null;
  createdAt: Date;
}

export interface ShoppingItemRecord {
  id: string;
  checkoutId: string;
  productId: string | null;
  nameSnapshot: string;
  categoryIdSnapshot: string;
  quantityMilli: number;
  unit: ShoppingUnit;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
  createdAt: Date;
}

export interface ShoppingCheckoutDetailRecord {
  id: string;
  workspaceId: string;
  tripId: string;
  clientCheckoutId: string;
  payloadHash: string;
  transactionId: string;
  accountId: string;
  purchasedAt: Date;
  itemsSumCents: number;
  totalPaidCents: number;
  adjustmentCents: number;
  createdBy: string | null;
  createdAt: Date;
  items: ShoppingItemRecord[];
}

export interface ShoppingProductRecord {
  id: string;
  workspaceId: string;
  normalizedName: string;
  displayName: string;
  defaultCategoryId: string | null;
  lastUnit: ShoppingUnit;
  lastUnitPriceCents: number | null;
  lastPurchasedAt: Date | null;
  gtin: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShoppingProductHistoryEntry {
  itemId: string;
  checkoutId: string;
  transactionId: string;
  monthKey: string;
  purchasedAt: Date;
  quantityMilli: number;
  unit: ShoppingUnit;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
}

export interface MissingShoppingProductRecord {
  productId: string;
  displayName: string;
  defaultCategoryId: string | null;
  lastUnit: ShoppingUnit;
  lastUnitPriceCents: number | null;
  lastPurchasedAt: Date | null;
  monthsCount: number;
}

export interface MissingShoppingProductsResult {
  items: MissingShoppingProductRecord[];
  hasEnoughHistory: boolean;
}

export interface ShoppingCategoryRef {
  id: string;
  name: string;
  workspaceId: string | null;
  parentId: string | null;
}

export interface ExistingTransactionRef {
  id: string;
  workspaceId: string;
  accountId: string;
  type: string;
  status: string;
  affectsBalance: boolean;
  amount: bigint;
  date: Date;
}

export interface PersistShoppingItemInput {
  productId: string | null;
  name: string;
  normalizedName: string;
  categoryId: string;
  explicitCategory: boolean;
  quantityMilli: number;
  unit: ShoppingUnit;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
}

export interface PersistShoppingCheckoutInput {
  workspaceId: string;
  monthKey: string;
  tripTitle: string;
  clientCheckoutId: string;
  payloadHash: string;
  transactionId: string;
  accountId: string;
  purchasedAt: Date;
  itemsSumCents: number;
  totalPaidCents: number;
  adjustmentCents: number;
  createdBy: string | null;
  items: PersistShoppingItemInput[];
}

export abstract class ShoppingRepository {
  abstract findTripByMonth(
    workspaceId: string,
    monthKey: string,
  ): Promise<ShoppingTripRecord | null>;

  abstract findCheckoutsByTrip(
    workspaceId: string,
    tripId: string,
  ): Promise<ShoppingCheckoutSummaryRecord[]>;

  abstract findCheckoutByClientId(
    workspaceId: string,
    clientCheckoutId: string,
  ): Promise<ShoppingCheckoutDetailRecord | null>;

  abstract findCheckoutDetailById(
    workspaceId: string,
    checkoutId: string,
  ): Promise<ShoppingCheckoutDetailRecord | null>;

  abstract findCheckoutByTransactionId(
    workspaceId: string,
    transactionId: string,
  ): Promise<ShoppingCheckoutDetailRecord | null>;

  abstract searchProducts(
    workspaceId: string,
    query: string,
    limit: number,
  ): Promise<ShoppingProductRecord[]>;

  abstract findProductById(
    workspaceId: string,
    productId: string,
  ): Promise<ShoppingProductRecord | null>;

  abstract findProductsByIds(
    workspaceId: string,
    productIds: string[],
  ): Promise<ShoppingProductRecord[]>;

  abstract findProductHistory(
    workspaceId: string,
    productId: string,
    limit: number,
  ): Promise<ShoppingProductHistoryEntry[]>;

  abstract findMissingProducts(
    workspaceId: string,
    monthKey: string,
    previousMonthKeys: string[],
  ): Promise<MissingShoppingProductsResult>;

  abstract dismissMissingProduct(
    workspaceId: string,
    monthKey: string,
    productId: string,
  ): Promise<void>;

  abstract findRootSupermercadoCategory(
    workspaceId: string,
  ): Promise<ShoppingCategoryRef | null>;

  abstract findCategoriesByIds(
    workspaceId: string,
    categoryIds: string[],
  ): Promise<ShoppingCategoryRef[]>;

  abstract findExistingTransactionForAttach(
    workspaceId: string,
    accountId: string,
    transactionId: string,
  ): Promise<ExistingTransactionRef | null>;

  abstract runCheckoutTransaction<Result>(
    work: () => Promise<Result>,
  ): Promise<Result>;

  abstract persistCheckoutRecord(
    input: PersistShoppingCheckoutInput,
  ): Promise<ShoppingCheckoutDetailRecord>;
}
