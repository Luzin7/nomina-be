import { randomUUID } from 'node:crypto';
import { TransactionType } from '@constants/enums';
import { BudgetRepository } from '@modules/budget/repositories/contracts/BudgetRepository';
import {
  ShoppingCheckoutNotFoundError,
  ShoppingProductNotFoundError,
} from '@modules/shopping/errors';
import { ShoppingPresenter } from '@modules/shopping/presenters/shopping.presenter';
import { ShoppingRepository } from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Test } from '@nestjs/testing';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { DismissMissingShoppingProductService } from './dismiss-missing-shopping-product.service';
import { GetCurrentShoppingTripService } from './get-current-shopping-trip.service';
import { GetMissingShoppingProductsService } from './get-missing-shopping-products.service';
import { GetShoppingByTransactionService } from './get-shopping-by-transaction.service';
import { GetShoppingCheckoutService } from './get-shopping-checkout.service';
import { GetShoppingProductHistoryService } from './get-shopping-product-history.service';

const mockShoppingRepo = (): jest.Mocked<ShoppingRepository> => ({
  findTripByMonth: jest.fn(),
  findCheckoutsByTrip: jest.fn(),
  findCheckoutByClientId: jest.fn(),
  findCheckoutDetailById: jest.fn(),
  findCheckoutByTransactionId: jest.fn(),
  searchProducts: jest.fn(),
  findProductById: jest.fn(),
  findProductsByIds: jest.fn(),
  findProductHistory: jest.fn(),
  findMissingProducts: jest.fn(),
  dismissMissingProduct: jest.fn(),
  findRootSupermercadoCategory: jest.fn(),
  findCategoriesByIds: jest.fn(),
  findExistingTransactionForAttach: jest.fn(),
  runCheckoutTransaction: jest.fn(),
  persistCheckoutRecord: jest.fn(),
});

describe('shopping read and dismiss services', () => {
  const workspaceId = randomUUID();
  const supermercadoId = randomUUID();
  const childId = randomUUID();

  const snapshot = {
    id: randomUUID(),
    workspaceId,
    effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    monthlyIncome: 500_000,
    mode: 'fixed' as const,
    allocations: [
      {
        id: randomUUID(),
        categoryId: supermercadoId,
        categoryName: 'Supermercado',
        groupName: 'Essenciais',
        groupOrder: 1,
        categoryOrder: 1,
        percentageOfIncome: null,
        targetCents: 100_000,
      },
    ],
  };
  const buildTripService = async () => {
    const shoppingRepo = mockShoppingRepo();
    const budgetRepo: jest.Mocked<
      Pick<
        BudgetRepository,
        'resolveSnapshot' | 'findCompletedExpenseByCategory' | 'findCategoryMap'
      >
    > = {
      resolveSnapshot: jest.fn().mockResolvedValue(snapshot),
      findCompletedExpenseByCategory: jest.fn().mockResolvedValue({
        [supermercadoId]: 40_000,
        [childId]: 15_000,
      }),
      findCategoryMap: jest.fn().mockResolvedValue({
        [supermercadoId]: {
          name: 'Supermercado',
          type: TransactionType.EXPENSE,
          parentId: null,
          isHidden: false,
        },
        [childId]: {
          name: 'Mercearia',
          type: TransactionType.EXPENSE,
          parentId: supermercadoId,
          isHidden: false,
        },
      }),
    };
    const timezone = {
      execute: jest.fn().mockResolvedValue('America/Recife'),
    };
    const dateProvider = {
      startOfMonth: jest.fn(() => new Date('2026-01-01T03:00:00Z')),
      endOfMonth: jest.fn(() => new Date('2026-02-01T02:59:59Z')),
    };

    shoppingRepo.findTripByMonth.mockResolvedValueOnce(null);
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValue({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });

    const testingModule = await Test.createTestingModule({
      providers: [
        GetCurrentShoppingTripService,
        { provide: ShoppingRepository, useValue: shoppingRepo },
        { provide: BudgetRepository, useValue: budgetRepo },
        { provide: GetWorkspaceTimezoneService, useValue: timezone },
        { provide: DateProvider, useValue: dateProvider },
      ],
    }).compile();
    const service = testingModule.get(GetCurrentShoppingTripService);
    return { service, shoppingRepo, budgetRepo };
  };

  it.each([
    { status: 'category_missing', hasRoot: false, budget: null },
    { status: 'no_budget', hasRoot: true, budget: null },
    {
      status: 'no_allocation',
      hasRoot: true,
      budget: { ...snapshot, allocations: [] },
    },
  ])(
    'reports $status for a missing budget summary',
    async ({ status, hasRoot, budget }) => {
      const { service, shoppingRepo, budgetRepo } = await buildTripService();
      if (hasRoot === false)
        shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce(null);
      budgetRepo.resolveSnapshot.mockResolvedValueOnce(budget);
      const result = await service.execute({
        workspaceId,
        monthKey: '2026-01',
      });
      if (result.isLeft()) throw result.value;
      expect(ShoppingPresenter.currentTripToHTTP(result.value)).toEqual({
        trip: null,
        checkouts: [],
        itemCount: 0,
        supermercadoBudgetStatus: status,
        supermercadoBudget: null,
      });
      expect(budgetRepo.findCompletedExpenseByCategory).not.toHaveBeenCalled();
    },
  );

  it('rolls child category expenses into Supermercado budget summary', async () => {
    const { service } = await buildTripService();
    const result = await service.execute({ workspaceId, monthKey: '2026-01' });
    if (result.isLeft()) throw result.value;
    expect(
      ShoppingPresenter.currentTripToHTTP(result.value)
        .supermercadoBudgetStatus,
    ).toBe('available');

    expect(result.isRight()).toBe(true);
    expect(result.value.supermercadoBudget).toEqual({
      categoryId: supermercadoId,
      allocatedCents: 100_000,
      spentCents: 55_000,
      remainingCents: 45_000,
    });
    expect(result.value.itemCount).toBe(0);
  });

  it('requests the three preceding months across year boundary', async () => {
    const shoppingRepo = mockShoppingRepo();
    shoppingRepo.findMissingProducts.mockResolvedValueOnce({
      items: [],
      hasEnoughHistory: false,
    });

    const service = new GetMissingShoppingProductsService(shoppingRepo);
    await service.execute({ workspaceId, monthKey: '2026-02' });

    expect(shoppingRepo.findMissingProducts).toHaveBeenCalledWith(
      workspaceId,
      '2026-02',
      ['2026-01', '2025-12', '2025-11'],
    );
  });

  it('returns not found when dismissing or loading history for unknown product', async () => {
    const shoppingRepo = mockShoppingRepo();
    shoppingRepo.findProductById.mockResolvedValue(null);
    const productId = randomUUID();

    const dismissResult = await new DismissMissingShoppingProductService(
      shoppingRepo,
    ).execute({ workspaceId, monthKey: '2026-01', productId });
    const historyResult = await new GetShoppingProductHistoryService(
      shoppingRepo,
    ).execute({ workspaceId, productId, limit: 12 });

    expect(dismissResult.value).toBeInstanceOf(ShoppingProductNotFoundError);
    expect(historyResult.value).toBeInstanceOf(ShoppingProductNotFoundError);
  });

  it('returns not found for missing checkout and null for missing transaction lookup', async () => {
    const shoppingRepo = mockShoppingRepo();
    shoppingRepo.findCheckoutDetailById.mockResolvedValueOnce(null);
    shoppingRepo.findCheckoutByTransactionId.mockResolvedValueOnce(null);

    const checkoutResult = await new GetShoppingCheckoutService(
      shoppingRepo,
    ).execute({ workspaceId, checkoutId: randomUUID() });
    const byTxResult = await new GetShoppingByTransactionService(
      shoppingRepo,
    ).execute({ workspaceId, transactionId: randomUUID() });

    expect(checkoutResult.value).toBeInstanceOf(ShoppingCheckoutNotFoundError);
    expect(byTxResult.isRight()).toBe(true);
    if (byTxResult.isRight()) {
      expect(byTxResult.value).toEqual({ checkout: null });
    }
  });
});
