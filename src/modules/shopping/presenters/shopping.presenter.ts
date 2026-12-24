import type {
  MissingShoppingProductRecord,
  ShoppingCheckoutDetailRecord,
  ShoppingCheckoutSummaryRecord,
  ShoppingItemRecord,
  ShoppingProductHistoryEntry,
  ShoppingProductRecord,
  ShoppingTripRecord,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import type { GetCurrentShoppingTripResponse } from '@modules/shopping/services/get-current-shopping-trip.service';

export class ShoppingPresenter {
  static currentTripToHTTP(result: GetCurrentShoppingTripResponse) {
    return {
      trip: ShoppingPresenter.tripToHTTP(result.trip),
      checkouts: result.checkouts.map(ShoppingPresenter.checkoutSummaryToHTTP),
      itemCount: result.itemCount,
      supermercadoBudget: result.supermercadoBudget,
      supermercadoBudgetStatus: result.supermercadoBudgetStatus,
    };
  }

  static tripToHTTP(trip: ShoppingTripRecord | null) {
    if (!trip) return null;

    return {
      id: trip.id,
      monthKey: trip.monthKey,
      title: trip.title,
      status: trip.status,
      createdAt: trip.createdAt.toISOString(),
      updatedAt: trip.updatedAt.toISOString(),
    };
  }

  static checkoutSummaryToHTTP(checkout: ShoppingCheckoutSummaryRecord) {
    return {
      id: checkout.id,
      tripId: checkout.tripId,
      clientCheckoutId: checkout.clientCheckoutId,
      transactionId: checkout.transactionId,
      accountId: checkout.accountId,
      purchasedAt: checkout.purchasedAt.toISOString(),
      itemsSumCents: checkout.itemsSumCents,
      totalPaidCents: checkout.totalPaidCents,
      adjustmentCents: checkout.adjustmentCents,
      itemCount: checkout.itemCount,
      createdAt: checkout.createdAt.toISOString(),
    };
  }

  static itemToHTTP(item: ShoppingItemRecord) {
    return {
      id: item.id,
      checkoutId: item.checkoutId,
      productId: item.productId,
      nameSnapshot: item.nameSnapshot,
      categoryIdSnapshot: item.categoryIdSnapshot,
      quantityMilli: item.quantityMilli,
      unit: item.unit,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: item.lineTotalCents,
      createdAt: item.createdAt.toISOString(),
    };
  }

  static checkoutDetailToHTTP(checkout: ShoppingCheckoutDetailRecord) {
    return {
      id: checkout.id,
      tripId: checkout.tripId,
      clientCheckoutId: checkout.clientCheckoutId,
      transactionId: checkout.transactionId,
      accountId: checkout.accountId,
      purchasedAt: checkout.purchasedAt.toISOString(),
      itemsSumCents: checkout.itemsSumCents,
      totalPaidCents: checkout.totalPaidCents,
      adjustmentCents: checkout.adjustmentCents,
      createdAt: checkout.createdAt.toISOString(),
      items: checkout.items.map((item) => ShoppingPresenter.itemToHTTP(item)),
    };
  }

  static productToHTTP(product: ShoppingProductRecord) {
    return {
      id: product.id,
      normalizedName: product.normalizedName,
      displayName: product.displayName,
      defaultCategoryId: product.defaultCategoryId,
      lastUnit: product.lastUnit,
      lastUnitPriceCents: product.lastUnitPriceCents,
      lastPurchasedAt: product.lastPurchasedAt
        ? product.lastPurchasedAt.toISOString()
        : null,
      gtin: product.gtin,
    };
  }

  static historyEntryToHTTP(entry: ShoppingProductHistoryEntry) {
    return {
      itemId: entry.itemId,
      checkoutId: entry.checkoutId,
      transactionId: entry.transactionId,
      monthKey: entry.monthKey,
      purchasedAt: entry.purchasedAt.toISOString(),
      quantityMilli: entry.quantityMilli,
      unit: entry.unit,
      unitPriceCents: entry.unitPriceCents,
      lineTotalCents: entry.lineTotalCents,
    };
  }

  static missingItemToHTTP(item: MissingShoppingProductRecord) {
    return {
      productId: item.productId,
      displayName: item.displayName,
      defaultCategoryId: item.defaultCategoryId,
      lastUnit: item.lastUnit,
      lastUnitPriceCents: item.lastUnitPriceCents,
      lastPurchasedAt: item.lastPurchasedAt
        ? item.lastPurchasedAt.toISOString()
        : null,
      monthsCount: item.monthsCount,
    };
  }
}
