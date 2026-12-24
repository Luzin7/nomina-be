import { BudgetRepository } from '@modules/budget/repositories/contracts/BudgetRepository';
import { parentMapOf } from '@modules/budget/valueObjects/BudgetPlanSides';
import { attributeSpendToAllocations } from '@modules/budget/valueObjects/BudgetSpendAttribution';
import {
  ShoppingCheckoutSummaryRecord,
  ShoppingRepository,
  ShoppingTripRecord,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Injectable } from '@nestjs/common';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { Service } from '@shared/core/contracts/Service';
import { Either, right } from '@shared/core/errors/Either';

export interface SupermercadoBudgetSummary {
  categoryId: string;
  allocatedCents: number;
  spentCents: number;
  remainingCents: number;
}

export interface GetCurrentShoppingTripRequest {
  workspaceId: string;
  monthKey: string;
}

type SupermercadoBudgetResult =
  | {
      supermercadoBudgetStatus: 'available';
      supermercadoBudget: SupermercadoBudgetSummary;
    }
  | {
      supermercadoBudgetStatus:
        | 'category_missing'
        | 'no_budget'
        | 'no_allocation';
      supermercadoBudget: null;
    };

export type GetCurrentShoppingTripResponse = SupermercadoBudgetResult & {
  trip: ShoppingTripRecord | null;
  checkouts: ShoppingCheckoutSummaryRecord[];
  itemCount: number;
};

@Injectable()
export class GetCurrentShoppingTripService implements Service<
  GetCurrentShoppingTripRequest,
  Error,
  GetCurrentShoppingTripResponse
> {
  constructor(
    private readonly shoppingRepository: ShoppingRepository,
    private readonly budgetRepository: BudgetRepository,
    private readonly workspaceTimezone: GetWorkspaceTimezoneService,
    private readonly dateProvider: DateProvider,
  ) {}

  async execute(
    request: GetCurrentShoppingTripRequest,
  ): Promise<Either<Error, GetCurrentShoppingTripResponse>> {
    const { workspaceId, monthKey } = request;
    const trip = await this.shoppingRepository.findTripByMonth(
      workspaceId,
      monthKey,
    );
    const checkouts = trip
      ? await this.shoppingRepository.findCheckoutsByTrip(workspaceId, trip.id)
      : [];
    const itemCount = checkouts.reduce(
      (total, checkout) => total + checkout.itemCount,
      0,
    );
    const budget = await this.resolveSupermercadoBudget(workspaceId, monthKey);

    return right({ trip, checkouts, itemCount, ...budget });
  }

  private async resolveSupermercadoBudget(
    workspaceId: string,
    monthKey: string,
  ): Promise<SupermercadoBudgetResult> {
    const rootCategory =
      await this.shoppingRepository.findRootSupermercadoCategory(workspaceId);
    if (rootCategory === null) {
      return {
        supermercadoBudgetStatus: 'category_missing',
        supermercadoBudget: null,
      };
    }

    const timezone = await this.workspaceTimezone.execute(workspaceId);
    const referenceDate = `${monthKey}-01`;
    const monthStart = this.dateProvider.startOfMonth(referenceDate, timezone);
    const monthEnd = this.dateProvider.endOfMonth(referenceDate, timezone);
    const snapshot = await this.budgetRepository.resolveSnapshot(
      workspaceId,
      monthStart,
    );
    if (snapshot === null) {
      return {
        supermercadoBudgetStatus: 'no_budget',
        supermercadoBudget: null,
      };
    }

    const visibleAllocations = snapshot.allocations.filter(
      (allocation) => allocation.categoryName !== null,
    );
    const allocation = visibleAllocations.find(
      (entry) => entry.categoryId === rootCategory.id,
    );
    if (allocation === undefined) {
      return {
        supermercadoBudgetStatus: 'no_allocation',
        supermercadoBudget: null,
      };
    }

    const [expensesByCategory, categoryMap] = await Promise.all([
      this.budgetRepository.findCompletedExpenseByCategory(
        workspaceId,
        monthStart,
        monthEnd,
      ),
      this.budgetRepository.findCategoryMap(workspaceId),
    ]);
    const { spentByAllocation } = attributeSpendToAllocations(
      expensesByCategory,
      parentMapOf(categoryMap),
      new Set(visibleAllocations.map((entry) => entry.categoryId)),
    );
    const spentCents = spentByAllocation[rootCategory.id] ?? 0;

    return {
      supermercadoBudgetStatus: 'available',
      supermercadoBudget: {
        categoryId: rootCategory.id,
        allocatedCents: allocation.targetCents,
        spentCents,
        remainingCents: allocation.targetCents - spentCents,
      },
    };
  }
}
