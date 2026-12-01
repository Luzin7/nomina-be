import { TransactionType } from '@constants/enums';
import { INVESTMENTS_CATEGORY_NAME } from '@constants/incomeCategories';
import { InMemoryCacheProvider } from '@shared/cache/test-helpers/in-memory-cache';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { makeCreditCard } from '@modules/account/test-helpers/mock-factories';
import { BudgetPresenter } from '@modules/budget/presenters/Budget.presenter';
import {
  BudgetSnapshot,
  BudgetRepository,
  CategoryMapEntry,
} from '@modules/budget/repositories/contracts/BudgetRepository';
import { SaveCardCycleBudgetService } from '@modules/card-cycle/features/save-card-cycle-budget/save-card-cycle-budget.handler';
import { CardCycleRepository } from '@modules/card-cycle/repositories/contracts/CardCycleRepository';
import {
  type BudgetSuggestion,
  ResolveBudgetSuggestionService,
} from '@modules/budget/services/resolve-budget-suggestion.service';
import {
  buildSplitSuggestion,
  type SuggestedAllocation,
  type SuggestionCategory,
} from '@modules/budget/valueObjects/SplitSuggestion';
import { FindMonthSummaryService } from '@modules/report/features/get-month-summary/get-month-summary.service';
import { MonthProjection } from '@modules/report/valueObjects/MonthProjection';
import { MonthSummary } from '@modules/report/valueObjects/MonthSummary';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import { captureException } from '@sentry/nestjs';
import { left, right } from '@shared/core/errors/Either';
import { GetBudgetStatusService } from './get-status.handler';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

const captureExceptionMock = captureException as jest.MockedFunction<
  typeof captureException
>;

const TIMEZONE = 'America/Sao_Paulo';
const NOW = new Date('2026-11-15T12:00:00.000Z');
const NOVEMBER_START = new Date('2026-11-01T03:00:00.000Z');
const SEPTEMBER_START = new Date('2026-09-01T03:00:00.000Z');

const PROJECTION: MonthProjection = {
  expectedIncome: 100_000,
  expectedExpense: 60_000,
  expectedBalance: 40_000,
  realized: { totalIncome: 50_000, totalExpense: 20_000 },
  scheduled: { totalIncome: 0, totalExpense: 0 },
  recurringNotYetGenerated: { totalIncome: 0, totalExpense: 0 },
  fixedBillsDue: 5_000,
  accountedExpense: 20_000,
  variableRemaining: 10_000,
  paceDaily: 1_000,
  paceRemaining: 10_000,
  paceBalance: 5_000,
  daysRemaining: 10,
  usualExpense: 55_000,
  basisMonths: 3,
  hasHistory: true,
};

function makeSnapshot(overrides: Partial<BudgetSnapshot> = {}): BudgetSnapshot {
  return {
    id: 'budget-1',
    workspaceId: 'ws-1',
    effectiveFrom: NOVEMBER_START,
    monthlyIncome: 100_000,
    mode: 'percentage',
    allocations: [
      {
        id: 'allocation-1',
        categoryId: 'cat-1',
        categoryName: 'Moradia',
        groupName: 'Custos fixos',
        groupOrder: 0,
        categoryOrder: 0,
        percentageOfIncome: 60,
        targetCents: 60_000,
      },
      {
        id: 'allocation-2',
        categoryId: 'cat-2',
        categoryName: 'Lazer',
        groupName: 'Conforto',
        groupOrder: 1,
        categoryOrder: 0,
        percentageOfIncome: 40,
        targetCents: 40_000,
      },
    ],
    ...overrides,
  };
}

const INVESTMENTS_ROOT = '20dad8a4-4f14-473e-ae46-6886206e1c50';

const expenseCategory = (
  name: string,
  parentId: string | null = null,
  isHidden = false,
): CategoryMapEntry => ({
  name,
  type: TransactionType.EXPENSE,
  parentId,
  isHidden,
});

const ROOT_CATEGORIES: Record<string, CategoryMapEntry> = {
  'cat-1': expenseCategory('Moradia'),
  'cat-2': expenseCategory('Lazer'),
  [INVESTMENTS_ROOT]: expenseCategory(INVESTMENTS_CATEGORY_NAME),
};

const categoryMapOf = (
  overrides: Record<string, CategoryMapEntry> = {},
): Record<string, CategoryMapEntry> => ({ ...ROOT_CATEGORIES, ...overrides });

function planAllocationsOf(
  housingCents: number,
  leisureCents: number,
): BudgetSnapshot['allocations'] {
  return [
    {
      id: 'allocation-1',
      categoryId: 'cat-1',
      categoryName: 'Moradia',
      groupName: 'Custos fixos',
      groupOrder: 0,
      categoryOrder: 0,
      percentageOfIncome: 20,
      targetCents: housingCents,
    },
    {
      id: 'allocation-2',
      categoryId: 'cat-2',
      categoryName: 'Lazer',
      groupName: 'Conforto',
      groupOrder: 1,
      categoryOrder: 0,
      percentageOfIncome: 20,
      targetCents: leisureCents,
    },
    {
      id: 'allocation-3',
      categoryId: INVESTMENTS_ROOT,
      categoryName: 'Investimentos',
      groupName: 'Investimentos',
      groupOrder: 2,
      categoryOrder: 0,
      percentageOfIncome: 10,
      targetCents: 30_000,
    },
  ];
}

function makeSummary(): MonthSummary {
  return MonthSummary.create({
    month: NOVEMBER_START,
    totalIncome: 50_000,
    totalExpense: 20_000,
    totalCheckingBalance: 0,
    totalInvestmentBalance: 0,
    totalCreditCardBalance: 0,
    rate: { currentMonthSaving: 0, previousMonthCompareSaving: 0 },
    previousMonthToDate: { totalIncome: 0, totalExpense: 0 },
    projection: PROJECTION,
  });
}

function makeSuggestion(
  overrides: Partial<BudgetSuggestion> = {},
): BudgetSuggestion {
  return {
    month: '2026-11',
    monthStart: NOVEMBER_START,
    basisMonths: 3,
    income: { status: 'set' },
    split: { status: 'unavailable' },
    plan: null,
    planEligible: true,
    ...overrides,
  };
}

describe('GetBudgetStatusService', () => {
  let service: GetBudgetStatusService;
  let repository: jest.Mocked<BudgetRepository>;
  let findMonthSummary: jest.Mocked<FindMonthSummaryService>;
  let resolveSuggestion: jest.Mocked<ResolveBudgetSuggestionService>;
  let workspaceTimezone: jest.Mocked<GetWorkspaceTimezoneService>;
  let dateProvider: DayJsDateProvider;

  beforeEach(() => {
    repository = {
      resolveSnapshot: jest.fn(),
      findCategoriesByIds: jest.fn(),
      findCompletedExpenseByCategory: jest.fn().mockResolvedValue({}),
      findCategoryMap: jest.fn().mockResolvedValue(ROOT_CATEGORIES),
      saveSnapshot: jest.fn(),
      findRecurringMonthlyIncomeCents: jest.fn(),
      findPresetCategories: jest.fn(),
    } as unknown as jest.Mocked<BudgetRepository>;

    findMonthSummary = {
      execute: jest.fn().mockResolvedValue(right(makeSummary())),
    } as unknown as jest.Mocked<FindMonthSummaryService>;

    resolveSuggestion = {
      execute: jest.fn().mockResolvedValue(right(makeSuggestion())),
    } as unknown as jest.Mocked<ResolveBudgetSuggestionService>;

    workspaceTimezone = {
      execute: jest.fn().mockResolvedValue(TIMEZONE),
    } as unknown as jest.Mocked<GetWorkspaceTimezoneService>;

    dateProvider = new DayJsDateProvider();
    jest.spyOn(dateProvider, 'now').mockReturnValue(NOW);

    service = new GetBudgetStatusService(
      repository,
      findMonthSummary,
      resolveSuggestion,
      workspaceTimezone,
      dateProvider,
      new InMemoryCacheProvider(),
    );
  });

  afterEach(() => jest.clearAllMocks());

  it('returns exists false when no snapshot is at or before the month', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(null);

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 10,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight()) return;
    expect(result.value).toEqual({ exists: false });
    expect(repository.resolveSnapshot).toHaveBeenCalledWith(
      'ws-1',
      new Date('2026-10-01T03:00:00.000Z'),
    );
  });

  it('resolves the snapshot in force for the requested month', async () => {
    const snapshot = makeSnapshot({ effectiveFrom: NOVEMBER_START });
    repository.resolveSnapshot.mockImplementation(
      async (_workspaceId, monthStart) =>
        monthStart.getTime() >= snapshot.effectiveFrom.getTime()
          ? snapshot
          : null,
    );

    const before = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 10,
      year: 2026,
    });
    const after = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 12,
      year: 2026,
    });

    expect(before.isRight() && before.value).toEqual({ exists: false });
    expect(after.isRight() && after.value.exists).toBe(true);
  });

  it('reports a snapshot without income as null income and null percentages', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        monthlyIncome: null,
        allocations: makeSnapshot().allocations.map((allocation) => ({
          ...allocation,
          percentageOfIncome: null,
        })),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.monthlyIncomeCents).toBeNull();
    expect(result.value.unallocatedIncomeCents).toBe(0);
    expect(result.value.allocationState).toBe('balanced');
    expect(result.value.totalTargetCents).toBe(100_000);
    expect(
      result.value.allocations.map(
        (allocation) => allocation.percentageOfIncome,
      ),
    ).toEqual([null, null]);
    expect(result.value.pillars.map((pillar) => pillar.percentage)).toEqual([
      null,
      null,
    ]);
    expect(BudgetPresenter.toStatus(result.value)).toMatchObject({
      monthlyIncomeCents: null,
    });
  });

  it('pins the exact status response of a null-income snapshot', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        monthlyIncome: null,
        allocations: makeSnapshot().allocations.map((allocation) => ({
          ...allocation,
          percentageOfIncome: null,
        })),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    if (!result.isRight()) throw result.value;
    expect(BudgetPresenter.toStatus(result.value)).toEqual({
      exists: true,
      mode: 'percentage',
      monthlyIncomeCents: null,
      planEligible: true,
      effectiveFrom: NOVEMBER_START,
      allocations: [
        {
          categoryId: 'cat-1',
          categoryName: 'Moradia',
          groupName: 'Custos fixos',
          targetCents: 60_000,
          spentCents: 0,
          remainingCents: 60_000,
          percentageOfIncome: null,
          percentageUsed: 0,
        },
        {
          categoryId: 'cat-2',
          categoryName: 'Lazer',
          groupName: 'Conforto',
          targetCents: 40_000,
          spentCents: 0,
          remainingCents: 40_000,
          percentageOfIncome: null,
          percentageUsed: 0,
        },
      ],
      pillars: [
        {
          groupName: 'Custos fixos',
          targetCents: 60_000,
          spentCents: 0,
          percentage: null,
        },
        {
          groupName: 'Conforto',
          targetCents: 40_000,
          spentCents: 0,
          percentage: null,
        },
      ],
      unallocatedSpent: 0,
      totalTargetCents: 100_000,
      unallocatedIncomeCents: 0,
      allocationState: 'balanced',
      totalSpent: 0,
      investRootCategoryId: INVESTMENTS_ROOT,
      controlledSpendCents: 0,
      controlledPlanCents: 100_000,
      investSpendCents: 0,
      investPlanCents: 0,
      unbudgetedSpendCents: 0,
      unbudgetedCategories: [],
      overPlanCents: 0,
      projection: {
        expectedIncome: 1000,
        expectedExpense: 600,
        expectedBalance: 400,
        realized: { totalIncome: 500, totalExpense: 200 },
        scheduled: { totalIncome: 0, totalExpense: 0 },
        recurringNotYetGenerated: { totalIncome: 0, totalExpense: 0 },
        fixedBillsDue: 50,
        accountedExpense: 200,
        variableRemaining: 100,
        paceDaily: 10,
        paceRemaining: 100,
        paceBalance: 50,
        daysRemaining: 10,
        usualExpense: 550,
        basisMonths: 3,
        hasHistory: true,
      },
    });
  });

  it('carries the plan eligibility of the current month', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    resolveSuggestion.execute.mockResolvedValueOnce(
      right(makeSuggestion({ planEligible: false })),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    if (!result.isRight()) throw result.value;
    expect(BudgetPresenter.toStatus(result.value)).toMatchObject({
      exists: true,
      planEligible: false,
    });
    expect(resolveSuggestion.execute).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
    });
  });

  it('reports a failed suggestion resolution while keeping the plan ineligible', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    resolveSuggestion.execute.mockResolvedValueOnce(
      left(new Error('suggestion resolution failed')),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    if (!result.isRight()) throw result.value;
    expect(BudgetPresenter.toStatus(result.value)).toMatchObject({
      exists: true,
      planEligible: false,
    });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    expect(captureExceptionMock).toHaveBeenCalledWith(expect.any(Error), {
      extra: { workspaceId: 'ws-1' },
    });
  });

  it('reports no error when the workspace is simply ineligible', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    resolveSuggestion.execute.mockResolvedValueOnce(
      right(makeSuggestion({ planEligible: false })),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    if (!result.isRight()) throw result.value;
    expect(BudgetPresenter.toStatus(result.value)).toMatchObject({
      exists: true,
      planEligible: false,
    });
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it('passes the projection through unchanged', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.projection).toBe(PROJECTION);
    expect(BudgetPresenter.toStatus(result.value).projection).toEqual({
      expectedIncome: 1000,
      expectedExpense: 600,
      expectedBalance: 400,
      realized: { totalIncome: 500, totalExpense: 200 },
      scheduled: { totalIncome: 0, totalExpense: 0 },
      recurringNotYetGenerated: { totalIncome: 0, totalExpense: 0 },
      fixedBillsDue: 50,
      accountedExpense: 200,
      variableRemaining: 100,
      paceDaily: 10,
      paceRemaining: 100,
      paceBalance: 50,
      daysRemaining: 10,
      usualExpense: 550,
      basisMonths: 3,
      hasHistory: true,
    });
  });

  it('returns a null projection for a past month while keeping the month data', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({ effectiveFrom: SEPTEMBER_START }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 10_000,
      'cat-2': 20_000,
    });

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 10,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.projection).toBeNull();
    expect(result.value.allocations).toEqual([
      {
        categoryId: 'cat-1',
        categoryName: 'Moradia',
        groupName: 'Custos fixos',
        targetCents: 60_000,
        spentCents: 10_000,
        remainingCents: 50_000,
        percentageOfIncome: 60,
        percentageUsed: 17,
      },
      {
        categoryId: 'cat-2',
        categoryName: 'Lazer',
        groupName: 'Conforto',
        targetCents: 40_000,
        spentCents: 20_000,
        remainingCents: 20_000,
        percentageOfIncome: 40,
        percentageUsed: 50,
      },
    ]);
    expect(result.value.pillars).toEqual([
      {
        groupName: 'Custos fixos',
        targetCents: 60_000,
        spentCents: 10_000,
        percentage: 60,
      },
      {
        groupName: 'Conforto',
        targetCents: 40_000,
        spentCents: 20_000,
        percentage: 40,
      },
    ]);
    expect(result.value.totalTargetCents).toBe(100_000);
    expect(result.value.totalSpent).toBe(30_000);
    expect(result.value.unallocatedSpent).toBe(0);
    expect(findMonthSummary.execute).not.toHaveBeenCalled();
  });

  it('returns a null projection for a future month', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 12,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.projection).toBeNull();
    expect(result.value.allocations).toHaveLength(2);
    expect(result.value.totalTargetCents).toBe(100_000);
    expect(result.value.totalSpent).toBe(0);
    expect(findMonthSummary.execute).not.toHaveBeenCalled();
  });

  it('computes spent, remaining and percentage used per category', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 30_000,
      'cat-2': 50_000,
      'cat-unallocated': 5_000,
    });

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations).toEqual([
      {
        categoryId: 'cat-1',
        categoryName: 'Moradia',
        groupName: 'Custos fixos',
        targetCents: 60_000,
        spentCents: 30_000,
        remainingCents: 30_000,
        percentageOfIncome: 60,
        percentageUsed: 50,
      },
      {
        categoryId: 'cat-2',
        categoryName: 'Lazer',
        groupName: 'Conforto',
        targetCents: 40_000,
        spentCents: 50_000,
        remainingCents: -10_000,
        percentageOfIncome: 40,
        percentageUsed: 125,
      },
    ]);
    expect(result.value.unallocatedSpent).toBe(5_000);
    expect(result.value.totalTargetCents).toBe(100_000);
    expect(result.value.totalSpent).toBe(85_000);
    expect(result.value.pillars).toEqual([
      {
        groupName: 'Custos fixos',
        targetCents: 60_000,
        spentCents: 30_000,
        percentage: 60,
      },
      {
        groupName: 'Conforto',
        targetCents: 40_000,
        spentCents: 50_000,
        percentage: 40,
      },
    ]);
  });

  it('ignores Investimentos over plan while every controlled root is under', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: planAllocationsOf(250_000, 250_000),
      }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 240_000,
      'cat-2': 240_000,
      'cat-aporte': 80_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({
        'cat-aporte': expenseCategory('Aporte', INVESTMENTS_ROOT),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.controlledPlanCents).toBe(500_000);
    expect(result.value.controlledSpendCents).toBe(480_000);
    expect(result.value.investPlanCents).toBe(30_000);
    expect(result.value.investSpendCents).toBe(80_000);
    expect(result.value.unbudgetedSpendCents).toBe(0);
    expect(result.value.overPlanCents).toBe(0);
  });

  it('charges the overage of an allocated root even when unbudgeted spend exists', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: planAllocationsOf(300_000, 209_278),
      }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 300_000,
      'cat-2': 222_763,
      [INVESTMENTS_ROOT]: 30_000,
    });

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.controlledPlanCents).toBe(509_278);
    expect(result.value.controlledSpendCents).toBe(522_763);
    expect(result.value.investSpendCents).toBe(30_000);
    expect(result.value.unbudgetedSpendCents).toBe(0);
    expect(result.value.overPlanCents).toBe(13_485);
    expect(result.value.totalSpent).toBe(552_763);
  });

  it('keeps spend outside the plan out of the overage', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: planAllocationsOf(300_000, 209_278),
      }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 250_000,
      'cat-2': 186_648,
      [INVESTMENTS_ROOT]: 30_000,
      'cat-compras': 70_033,
      'cat-servicos': 10_175,
      'cat-outros': 5_907,
    });

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.controlledSpendCents).toBe(436_648);
    expect(result.value.unbudgetedSpendCents).toBe(86_115);
    expect(result.value.investSpendCents).toBe(30_000);
    expect(result.value.overPlanCents).toBe(0);
    expect(result.value.totalSpent).toBe(552_763);
  });

  it('reports the overage of a controlled root above its line', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: planAllocationsOf(60_000, 40_000),
      }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-aluguel': 65_000,
      'cat-2': 40_000,
      [INVESTMENTS_ROOT]: 30_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({ 'cat-aluguel': expenseCategory('Aluguel', 'cat-1') }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.controlledSpendCents).toBe(105_000);
    expect(result.value.controlledPlanCents).toBe(100_000);
    expect(result.value.overPlanCents).toBe(5_000);
  });

  it('does not offset a controlled overage with the Investimentos leftover', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: planAllocationsOf(60_000, 40_000),
      }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 60_000,
      'cat-2': 45_000,
    });

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.investSpendCents).toBe(0);
    expect(result.value.investPlanCents).toBe(30_000);
    expect(result.value.overPlanCents).toBe(5_000);
  });

  it('rolls a child transaction up to its allocated parent', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-aluguel': 15_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({ 'cat-aluguel': expenseCategory('Aluguel', 'cat-1') }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations[0]).toMatchObject({
      categoryId: 'cat-1',
      spentCents: 15_000,
      remainingCents: 45_000,
      percentageUsed: 25,
    });
    expect(result.value.unallocatedSpent).toBe(0);
    expect(result.value.totalSpent).toBe(15_000);
    expect(result.value.pillars[0]).toMatchObject({
      groupName: 'Custos fixos',
      spentCents: 15_000,
    });
  });

  it('adds sibling child transactions under the allocated parent', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-aluguel': 10_000,
      'cat-internet': 5_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({
        'cat-aluguel': expenseCategory('Aluguel', 'cat-1'),
        'cat-internet': expenseCategory('Internet', 'cat-1'),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations[0].spentCents).toBe(15_000);
    expect(result.value.unallocatedSpent).toBe(0);
  });

  it('keeps a child of an unallocated parent as unallocated spend', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-cinema': 5_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({
        'cat-lazer': expenseCategory('Lazer'),
        'cat-cinema': expenseCategory('Cinema', 'cat-lazer'),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations[1].spentCents).toBe(0);
    expect(result.value.unallocatedSpent).toBe(5_000);
  });

  it('attributes spend to the nearest allocated category without double counting', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: [
          ...makeSnapshot().allocations,
          {
            id: 'allocation-3',
            categoryId: 'cat-aluguel',
            categoryName: 'Aluguel',
            groupName: 'Custos fixos',
            groupOrder: 0,
            categoryOrder: 1,
            percentageOfIncome: 0,
            targetCents: 20_000,
          },
        ],
      }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-aluguel': 10_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({ 'cat-aluguel': expenseCategory('Aluguel', 'cat-1') }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations[0].spentCents).toBe(0);
    expect(result.value.allocations[2].spentCents).toBe(10_000);
    expect(result.value.unallocatedSpent).toBe(0);
    expect(result.value.totalSpent).toBe(10_000);
  });

  it('keeps a budgeted category with zero spend at 0% used', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations[0]).toMatchObject({
      spentCents: 0,
      remainingCents: 60_000,
      percentageUsed: 0,
    });
  });

  it('hides allocations whose category no longer exists', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: [
          ...makeSnapshot().allocations,
          {
            id: 'allocation-3',
            categoryId: 'cat-deleted',
            categoryName: null,
            groupName: 'Conforto',
            groupOrder: 1,
            categoryOrder: 1,
            percentageOfIncome: 0,
            targetCents: 0,
          },
        ],
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations).toHaveLength(2);
    expect(
      result.value.allocations.some(
        (allocation) => allocation.categoryId === 'cat-deleted',
      ),
    ).toBe(false);
  });

  it('resolves the Investimentos root by name in each workspace', async () => {
    const otherInvestRoot = 'ws-2-investments-root';
    repository.resolveSnapshot
      .mockResolvedValueOnce(
        makeSnapshot({ allocations: planAllocationsOf(60_000, 40_000) }),
      )
      .mockResolvedValueOnce(
        makeSnapshot({
          allocations: [...planAllocationsOf(60_000, 40_000)].map(
            (allocation) =>
              allocation.categoryId === INVESTMENTS_ROOT
                ? { ...allocation, categoryId: otherInvestRoot }
                : allocation,
          ),
        }),
      );
    repository.findCompletedExpenseByCategory
      .mockResolvedValueOnce({ [INVESTMENTS_ROOT]: 20_000 })
      .mockResolvedValueOnce({ [otherInvestRoot]: 20_000 });
    repository.findCategoryMap
      .mockResolvedValueOnce(ROOT_CATEGORIES)
      .mockResolvedValueOnce({
        'cat-1': expenseCategory('Moradia'),
        'cat-2': expenseCategory('Lazer'),
        [otherInvestRoot]: expenseCategory(INVESTMENTS_CATEGORY_NAME),
      });

    const first = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });
    const second = await service.execute({
      workspaceId: 'ws-2',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    if (!first.isRight() || !first.value.exists) throw first.value;
    if (!second.isRight() || !second.value.exists) throw second.value;
    expect(first.value.investRootCategoryId).toBe(INVESTMENTS_ROOT);
    expect(second.value.investRootCategoryId).toBe(otherInvestRoot);
    expect(first.value.investSpendCents).toBe(20_000);
    expect(second.value.investSpendCents).toBe(20_000);
    expect(first.value.overPlanCents).toBe(0);
    expect(second.value.overPlanCents).toBe(0);
  });

  it('keeps every root controlled when the workspace has no Investimentos category', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 110_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce({
      'cat-1': expenseCategory('Moradia'),
      'cat-2': expenseCategory('Lazer'),
    });

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.investRootCategoryId).toBeNull();
    expect(result.value.controlledSpendCents).toBe(110_000);
    expect(result.value.investSpendCents).toBe(0);
    expect(result.value.overPlanCents).toBe(10_000);
  });

  it('leaves a hidden allocation out of the controlled plan', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: [
          ...makeSnapshot().allocations,
          {
            id: 'allocation-3',
            categoryId: 'cat-orfa',
            categoryName: null,
            groupName: 'Conforto',
            groupOrder: 1,
            categoryOrder: 1,
            percentageOfIncome: 0,
            targetCents: 50_000,
          },
        ],
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.controlledPlanCents).toBe(100_000);
    expect(result.value.totalTargetCents).toBe(150_000);
  });

  it('splits an allocated child and its unallocated sibling into disjoint buckets', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({ allocations: planAllocationsOf(60_000, 40_000) }),
    );
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-aluguel': 55_000,
      'cat-extra': 8_000,
      'cat-aporte': 30_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({
        'cat-aluguel': expenseCategory('Aluguel', 'cat-1'),
        'cat-extra': expenseCategory('Extra', 'cat-novo'),
        'cat-aporte': expenseCategory('Aporte', INVESTMENTS_ROOT),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) {
      throw new Error('expected a declared budget status');
    }
    expect(result.value.controlledSpendCents).toBe(55_000);
    expect(result.value.unbudgetedSpendCents).toBe(8_000);
    expect(result.value.investSpendCents).toBe(30_000);
    expect(result.value.totalSpent).toBe(93_000);
    expect(
      result.value.controlledSpendCents +
        result.value.unbudgetedSpendCents +
        result.value.investSpendCents,
    ).toBe(result.value.totalSpent);
  });

  it('counts unallocated spend under Investimentos as invest spend', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
      'cat-1': 10_000,
      'cat-aporte': 30_000,
      'cat-compras': 5_000,
    });
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({
        'cat-aporte': expenseCategory('Aporte', INVESTMENTS_ROOT),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) {
      throw new Error('expected a declared budget status');
    }
    expect(result.value.investSpendCents).toBe(30_000);
    expect(result.value.unbudgetedSpendCents).toBe(5_000);
    expect(result.value.unallocatedSpent).toBe(35_000);
    expect(
      result.value.controlledSpendCents +
        result.value.investSpendCents +
        result.value.unbudgetedSpendCents,
    ).toBe(result.value.totalSpent);
  });

  it('keeps a child of Investimentos out of the controlled set', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        allocations: [
          ...makeSnapshot().allocations,
          {
            id: 'allocation-3',
            categoryId: 'cat-aporte',
            categoryName: 'Aporte',
            groupName: 'Investimentos',
            groupOrder: 2,
            categoryOrder: 0,
            percentageOfIncome: 10,
            targetCents: 10_000,
          },
        ],
      }),
    );
    repository.findCategoryMap.mockResolvedValueOnce(
      categoryMapOf({
        'cat-aporte': expenseCategory('Aporte', INVESTMENTS_ROOT),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.controlledCategoryIds).toEqual(['cat-1', 'cat-2']);
  });

  it('reports the declared income and the summed plan separately in fixed mode', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        mode: 'fixed',
        monthlyIncome: 100_000,
        allocations: [
          {
            id: 'allocation-1',
            categoryId: 'cat-1',
            categoryName: 'Moradia',
            groupName: 'Custos fixos',
            groupOrder: 0,
            categoryOrder: 0,
            percentageOfIncome: 60,
            targetCents: 60_000,
          },
          {
            id: 'allocation-2',
            categoryId: 'cat-2',
            categoryName: 'Lazer',
            groupName: 'Conforto',
            groupOrder: 1,
            categoryOrder: 0,
            percentageOfIncome: 20,
            targetCents: 20_000,
          },
        ],
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.mode).toBe('fixed');
    expect(result.value.monthlyIncomeCents).toBe(100_000);
    expect(result.value.totalTargetCents).toBe(80_000);
    expect(result.value.monthlyIncomeCents).not.toBe(
      result.value.totalTargetCents,
    );
    expect(result.value.unallocatedIncomeCents).toBe(20_000);
    expect(result.value.allocationState).toBe('under');
    expect(
      result.value.allocations.map(
        (allocation) => allocation.percentageOfIncome,
      ),
    ).toEqual([60, 20]);
  });

  it('clamps unallocated income at zero and flags an over plan', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        mode: 'fixed',
        monthlyIncome: 100_000,
        allocations: [
          {
            id: 'allocation-1',
            categoryId: 'cat-1',
            categoryName: 'Moradia',
            groupName: 'Custos fixos',
            groupOrder: 0,
            categoryOrder: 0,
            percentageOfIncome: 60,
            targetCents: 60_000,
          },
          {
            id: 'allocation-2',
            categoryId: 'cat-2',
            categoryName: 'Lazer',
            groupName: 'Conforto',
            groupOrder: 1,
            categoryOrder: 0,
            percentageOfIncome: 50,
            targetCents: 50_000,
          },
        ],
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.monthlyIncomeCents).toBe(100_000);
    expect(result.value.totalTargetCents).toBe(110_000);
    expect(result.value.unallocatedIncomeCents).toBe(0);
    expect(result.value.allocationState).toBe('over');
  });

  it('is balanced when the plan equals the declared income', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.mode).toBe('percentage');
    expect(result.value.unallocatedIncomeCents).toBe(0);
    expect(result.value.allocationState).toBe('balanced');
  });

  it('reports a capped accepted split as under by the cents left out of whole reais', async () => {
    const incomeCents = 465_867;
    const categories: SuggestionCategory[] = [
      { id: 'cat-1', name: 'Moradia', parentId: null, hidden: false },
      { id: 'cat-2', name: 'Lazer', parentId: null, hidden: false },
      {
        id: INVESTMENTS_ROOT,
        name: INVESTMENTS_CATEGORY_NAME,
        parentId: null,
        hidden: false,
      },
    ];
    const spend = { 'cat-1': 416_000, [INVESTMENTS_ROOT]: 49_800 };
    const suggestionAt = (
      step: number,
      currentTargets: Record<string, number>,
    ): SuggestedAllocation[] =>
      buildSplitSuggestion({
        categories,
        spendByMonth: [spend, spend, spend],
        groupByCategoryName: {
          Moradia: 'essentials',
          Lazer: 'lifestyle',
          [INVESTMENTS_CATEGORY_NAME]: 'savings',
        },
        incomeBasisCents: incomeCents,
        bracket: {
          position: 3,
          shares: { essentials: 5000, lifestyle: 3000, savings: 2000 },
        },
        currentTargets,
        step,
        steps: 6,
      }).allocations;
    const targetsOf = (allocations: SuggestedAllocation[]) =>
      Object.fromEntries(
        allocations.map((allocation) => [
          allocation.categoryId,
          allocation.suggestedCents,
        ]),
      );
    const first = suggestionAt(1, {});
    const second = suggestionAt(2, targetsOf(first));
    const capped = suggestionAt(3, targetsOf(second));
    const cappedTotal = capped.reduce(
      (total, allocation) => total + allocation.suggestedCents,
      0,
    );

    expect(cappedTotal).toBe(incomeCents - 67);

    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        mode: 'fixed',
        monthlyIncome: incomeCents,
        allocations: capped.map((allocation, index) => ({
          id: `allocation-${index + 1}`,
          categoryId: allocation.categoryId,
          categoryName:
            categoryMapOf()[allocation.categoryId]?.name ??
            allocation.categoryId,
          groupName: allocation.categoryId,
          groupOrder: index,
          categoryOrder: 0,
          percentageOfIncome: null,
          targetCents: allocation.suggestedCents,
        })),
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    if (!result.isRight()) throw new Error('expected a right result');
    expect(result.value.exists).toBe(true);
    if (!result.value.exists) throw new Error('expected an existing status');
    expect(result.value.totalTargetCents).toBe(cappedTotal);
    expect(result.value.unallocatedIncomeCents).toBe(67);
    expect(result.value.allocationState).toBe('under');
  });

  it('sums the plan before dropping allocations whose category is gone', async () => {
    repository.resolveSnapshot.mockResolvedValueOnce(
      makeSnapshot({
        mode: 'fixed',
        monthlyIncome: 100_000,
        allocations: [
          ...makeSnapshot().allocations,
          {
            id: 'allocation-3',
            categoryId: 'cat-deleted',
            categoryName: null,
            groupName: 'Conforto',
            groupOrder: 1,
            categoryOrder: 1,
            percentageOfIncome: 25,
            targetCents: 25_000,
          },
        ],
      }),
    );

    const result = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(result.isRight()).toBe(true);
    if (!result.isRight() || !result.value.exists) return;
    expect(result.value.allocations).toHaveLength(2);
    expect(result.value.totalTargetCents).toBe(125_000);
    expect(result.value.allocationState).toBe('over');
  });

  it('keeps every budget figure unchanged after a card cycle limit is saved', async () => {
    repository.resolveSnapshot.mockResolvedValue(makeSnapshot());
    repository.findCompletedExpenseByCategory.mockResolvedValue({
      'cat-1': 10_000,
    });

    const before = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    const saveCardCycleBudget = new SaveCardCycleBudgetService(
      {
        findById: jest.fn().mockResolvedValue(makeCreditCard()),
      } as unknown as jest.Mocked<AccountRepository>,
      {
        materializePeriod: jest.fn(),
        findPeriod: jest.fn(),
        findApplicableBudget: jest.fn(),
        saveBudget: jest.fn().mockResolvedValue({
          id: 'card-cycle-budget-1',
          workspaceId: 'ws-1',
          accountId: 'acc-1',
          effectiveFrom: '2026-12-15',
          limitCents: 250_000,
        }),
        listPeriods: jest.fn(),
        sumCycleSpend: jest.fn(),
      } as unknown as jest.Mocked<CardCycleRepository>,
      dateProvider,
      new InMemoryCacheProvider(),
      { execute: jest.fn().mockResolvedValue('America/Sao_Paulo') } as never,
    );
    const saved = await saveCardCycleBudget.execute({
      workspaceId: 'ws-1',
      accountId: 'acc-1',
      effectiveFrom: '2026-12-15',
      limitCents: 250_000,
    });

    const after = await service.execute({
      workspaceId: 'ws-1',
      sub: 'user-1',
      month: 11,
      year: 2026,
    });

    expect(saved.isRight()).toBe(true);
    expect(after.isRight() && after.value).toMatchObject({
      exists: true,
      totalTargetCents: 100_000,
      totalSpent: 10_000,
      unallocatedSpent: 0,
      allocationState: 'balanced',
      allocations: [
        { categoryId: 'cat-1', spentCents: 10_000, remainingCents: 50_000 },
        { categoryId: 'cat-2', spentCents: 0, remainingCents: 40_000 },
      ],
    });
    expect(after.isRight() && after.value).toEqual(
      before.isRight() && before.value,
    );
  });

  describe('unbudgeted categories', () => {
    const readDeclaredStatus = async () => {
      const result = await service.execute({
        workspaceId: 'ws-1',
        sub: 'user-1',
        month: 11,
        year: 2026,
      });

      if (!result.isRight()) throw result.value;
      if (!result.value.exists) {
        throw new Error('expected a declared budget status');
      }

      return result.value;
    };

    it('splits the unbudgeted spend by root with name and amount', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(
        makeSnapshot({ allocations: planAllocationsOf(300_000, 209_278) }),
      );
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-1': 250_000,
        'cat-2': 186_648,
        [INVESTMENTS_ROOT]: 30_000,
        'cat-compras': 70_033,
        'cat-servicos': 10_175,
        'cat-outros': 5_907,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-compras': expenseCategory('Compras'),
          'cat-servicos': expenseCategory('Serviços'),
          'cat-outros': expenseCategory('Outros Gastos'),
        }),
      );

      const status = await readDeclaredStatus();

      expect(status.unbudgetedCategories).toEqual([
        {
          categoryId: 'cat-compras',
          categoryName: 'Compras',
          spendCents: 70_033,
        },
        {
          categoryId: 'cat-servicos',
          categoryName: 'Serviços',
          spendCents: 10_175,
        },
        {
          categoryId: 'cat-outros',
          categoryName: 'Outros Gastos',
          spendCents: 5_907,
        },
      ]);
      expect(status.unbudgetedSpendCents).toBe(86_115);
      expect(
        status.unbudgetedCategories.reduce(
          (total, { spendCents }) => total + spendCents,
          0,
        ),
      ).toBe(status.unbudgetedSpendCents);
    });

    it('lists a root that already has an allocated child with its partial share', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(
        makeSnapshot({
          allocations: [
            {
              id: 'allocation-aluguel',
              categoryId: 'cat-aluguel',
              categoryName: 'Aluguel',
              groupName: 'Custos fixos',
              groupOrder: 0,
              categoryOrder: 0,
              percentageOfIncome: 60,
              targetCents: 55_000,
            },
            makeSnapshot().allocations[1],
          ],
        }),
      );
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-aluguel': 55_000,
        'cat-condominio': 20_000,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-aluguel': expenseCategory('Aluguel', 'cat-1'),
          'cat-condominio': expenseCategory('Condomínio', 'cat-1'),
        }),
      );

      const status = await readDeclaredStatus();

      expect(status.unbudgetedSpendCents).toBe(20_000);
      expect(status.unbudgetedCategories).toEqual([
        { categoryId: 'cat-1', categoryName: 'Moradia', spendCents: 20_000 },
      ]);
      expect(status.controlledSpendCents).toBe(55_000);
      expect(status.controlledSpendCents + status.unbudgetedSpendCents).toBe(
        status.totalSpent,
      );
    });

    it('keeps a hidden root in the aggregate and out of the list', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-compras': 3_000,
        'cat-oculta': 7_000,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-compras': expenseCategory('Compras'),
          'cat-oculta': expenseCategory('Oculta', null, true),
        }),
      );

      const status = await readDeclaredStatus();
      const listed = status.unbudgetedCategories.reduce(
        (total, { spendCents }) => total + spendCents,
        0,
      );

      expect(status.unbudgetedSpendCents).toBe(10_000);
      expect(status.unbudgetedCategories).toEqual([
        {
          categoryId: 'cat-compras',
          categoryName: 'Compras',
          spendCents: 3_000,
        },
      ]);
      expect(status.unbudgetedSpendCents - listed).toBe(7_000);
    });

    it('keeps a non-expense root in the aggregate and out of the list', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-reembolso': 4_000,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-reembolso': {
            name: 'Reembolso',
            type: TransactionType.INCOME,
            parentId: null,
            isHidden: false,
          },
        }),
      );

      const status = await readDeclaredStatus();

      expect(status.unbudgetedSpendCents).toBe(4_000);
      expect(status.unbudgetedCategories).toEqual([]);
    });

    it('counts spend without a category in the aggregate only', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-1': 10_000,
        null: 4_000,
      });

      const status = await readDeclaredStatus();

      expect(status.unbudgetedSpendCents).toBe(4_000);
      expect(status.unbudgetedCategories).toEqual([]);
    });

    it('sums every listed root to the aggregate when no spend is excluded', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(
        makeSnapshot({ allocations: [makeSnapshot().allocations[1]] }),
      );
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-1': 10_000,
        'cat-condominio': 12_000,
        'cat-servicos': 8_000,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-condominio': expenseCategory('Condomínio', 'cat-1'),
          'cat-servicos': expenseCategory('Serviços'),
        }),
      );

      const status = await readDeclaredStatus();

      expect(status.unbudgetedSpendCents).toBe(30_000);
      expect(status.unbudgetedCategories).toEqual([
        { categoryId: 'cat-1', categoryName: 'Moradia', spendCents: 22_000 },
        {
          categoryId: 'cat-servicos',
          categoryName: 'Serviços',
          spendCents: 8_000,
        },
      ]);
      expect(
        status.unbudgetedCategories.reduce(
          (total, { spendCents }) => total + spendCents,
          0,
        ),
      ).toBe(status.unbudgetedSpendCents);
    });

    it('orders equal spend by category name', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-zebra': 5_000,
        'cat-agua': 5_000,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-zebra': expenseCategory('Zebra'),
          'cat-agua': expenseCategory('Água'),
        }),
      );

      const status = await readDeclaredStatus();

      expect(
        status.unbudgetedCategories.map(({ categoryName }) => categoryName),
      ).toEqual(['Água', 'Zebra']);
      expect(status.unbudgetedSpendCents).toBe(10_000);
    });

    it('is empty and keeps unbudgetedSpendCents at zero when every spend has a line', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-1': 10_000,
      });

      const status = await readDeclaredStatus();

      expect(status.unbudgetedSpendCents).toBe(0);
      expect(status.unbudgetedCategories).toEqual([]);
    });

    it('leaves spend under Investimentos out of the list', async () => {
      repository.resolveSnapshot.mockResolvedValueOnce(makeSnapshot());
      repository.findCompletedExpenseByCategory.mockResolvedValueOnce({
        'cat-aporte': 30_000,
      });
      repository.findCategoryMap.mockResolvedValueOnce(
        categoryMapOf({
          'cat-aporte': expenseCategory('Aporte', INVESTMENTS_ROOT),
        }),
      );

      const status = await readDeclaredStatus();

      expect(status.investSpendCents).toBe(30_000);
      expect(status.unbudgetedSpendCents).toBe(0);
      expect(status.unbudgetedCategories).toEqual([]);
    });
  });
});
