import { AccountType } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Injectable } from '@nestjs/common';
import { TokenPayloadBase } from '@providers/auth/strategys/jwtStrategy';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { buildCacheKey } from '@shared/cache/cache-key';
import { readThrough } from '@shared/cache/read-through';
import {
  LEDGER_CACHE_TTL_SECONDS,
  readLedgerGeneration,
} from '@shared/cache/report-cache';
import { Either, right } from '@shared/core/errors/Either';
import { MoneyUtils } from '@utils/MoneyUtils';
import { and, eq, gte, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BalanceEvolutionRequest } from './get-balance-evolution.dto';

type Request = BalanceEvolutionRequest & TokenPayloadBase;

export type DaySummary = {
  date: string;
  income: number;
  expense: number;
  balance: number;
  adjustment?: number;
};

type Response = {
  evolution: DaySummary[];
  investments: DaySummary[];
  netWorth: DaySummary[];
  totalInvested: number;
};

export type OpeningRow = {
  type: string;
  sourceType: string;
  destType: string | null;
  amount: number;
};

export type PeriodRow = OpeningRow & { date: Date };

type TypeResolver = (
  type: string,
  sourceType: string,
  destType: string | null,
) => string;

type QueryContext = {
  workspaceId: string;
  startDate: Date;
  endDate: Date;
};

type BalanceAdjustment = { date: Date; delta: number };

type BuildDailySummaryParams = {
  opening: OpeningRow[];
  period: PeriodRow[];
  resolve: TypeResolver;
  dateProvider: DateProvider;
  timezone: string;
  startDate: Date;
  endDate: Date;
  explicitStartBalance?: number;
  adjustments?: BalanceAdjustment[];
};

const CACHE_VERSION = 'v5';

const destAccount = alias(schema.accounts, 'dest_account');
const sumAmount = sql<number>`SUM(${schema.transactions.amount})`
  .mapWith(Number)
  .as('total_amount');

const selectFields = {
  type: schema.transactions.type,
  sourceType: schema.accounts.type,
  destType: destAccount.type,
  amount: sumAmount,
} as const;

const groupByFields = [
  schema.transactions.type,
  schema.accounts.type,
  destAccount.type,
] as const;

const isCompleted = eq(schema.transactions.status, 'COMPLETED');
const isNotCreditCard = ne(schema.accounts.type, AccountType.CREDIT_CARD);
const isNotInvestment = ne(schema.accounts.type, AccountType.INVESTMENT);

const isCreditCardPayment = and(
  eq(schema.transactions.type, 'TRANSFER'),
  eq(destAccount.type, AccountType.CREDIT_CARD),
);

const isInvestmentBoundary = and(
  eq(schema.transactions.type, 'TRANSFER'),
  or(
    eq(schema.accounts.type, AccountType.INVESTMENT),
    eq(destAccount.type, AccountType.INVESTMENT),
  ),
);

const generalFilter = or(
  and(
    sql`${schema.transactions.type} IN ('INCOME', 'EXPENSE')`,
    isNotCreditCard,
    isNotInvestment,
  ),
  isCreditCardPayment,
  isInvestmentBoundary,
);

const investmentBaseFilter = and(
  sql`${schema.transactions.type} IN ('INCOME', 'EXPENSE')`,
  eq(schema.accounts.type, AccountType.INVESTMENT),
);

const investmentTransferFilter = and(
  eq(schema.transactions.type, 'TRANSFER'),
  or(
    eq(destAccount.type, AccountType.INVESTMENT),
    eq(schema.accounts.type, AccountType.INVESTMENT),
  ),
);

const investmentFilter = or(investmentBaseFilter, investmentTransferFilter);

const netWorthFilter = sql`${schema.transactions.type} IN ('INCOME', 'EXPENSE')`;

export function resolveNetWorthType(type: string): string {
  return type;
}

export function resolveGeneralType(
  type: string,
  sourceType: string,
  destType: string | null,
): string {
  if (type === 'TRANSFER' && destType === AccountType.CREDIT_CARD)
    return 'EXPENSE';
  if (type === 'TRANSFER' && destType === AccountType.INVESTMENT)
    return 'EXPENSE';
  if (type === 'TRANSFER' && sourceType === AccountType.INVESTMENT)
    return 'INCOME';
  return type;
}

export function resolveInvestmentType(
  type: string,
  sourceType: string,
  destType: string | null,
): string {
  if (type === 'TRANSFER' && destType === AccountType.INVESTMENT)
    return 'INCOME';
  if (type === 'TRANSFER' && sourceType === AccountType.INVESTMENT)
    return 'EXPENSE';
  return type;
}

export function calculateNetPeriodEffect(
  period: PeriodRow[],
  resolve: TypeResolver,
): number {
  let net = 0;

  for (const row of period) {
    const effectiveType = resolve(row.type, row.sourceType, row.destType);
    if (effectiveType === 'INCOME') net += row.amount;
    if (effectiveType === 'EXPENSE') net -= row.amount;
  }

  return net;
}

type DailyBucket = { income: number; expense: number; adjustment: number };

type BuildDailyBucketsParams = {
  dateProvider: DateProvider;
  timezone: string;
  startDate: Date;
  endDate: Date;
};

function buildDailyBuckets({
  dateProvider,
  timezone,
  startDate,
  endDate,
}: BuildDailyBucketsParams): Map<string, DailyBucket> {
  const dailyMap = new Map<string, DailyBucket>();

  for (let dayOffset = 0; ; dayOffset++) {
    const day = dateProvider.add(startDate, dayOffset, 'day', timezone);
    if (day.getTime() > endDate.getTime()) break;
    dailyMap.set(dateProvider.format(day, 'YYYY-MM-DD', timezone), {
      income: 0,
      expense: 0,
      adjustment: 0,
    });
  }

  return dailyMap;
}

type AccumulatePeriodParams = {
  dailyMap: Map<string, DailyBucket>;
  period: PeriodRow[];
  resolve: TypeResolver;
  dateProvider: DateProvider;
  timezone: string;
};

function accumulatePeriod({
  dailyMap,
  period,
  resolve,
  dateProvider,
  timezone,
}: AccumulatePeriodParams): void {
  for (const row of period) {
    const dateKey = dateProvider.format(row.date, 'YYYY-MM-DD', timezone);
    const day = dailyMap.get(dateKey);
    if (!day) continue;

    const effectiveType = resolve(row.type, row.sourceType, row.destType);
    if (effectiveType === 'INCOME') day.income += row.amount;
    if (effectiveType === 'EXPENSE') day.expense += row.amount;
  }
}

function applyOpeningBalance(
  opening: OpeningRow[],
  resolve: TypeResolver,
): number {
  let balance = 0;

  for (const row of opening) {
    const effectiveType = resolve(row.type, row.sourceType, row.destType);
    if (effectiveType === 'INCOME') balance += row.amount;
    if (effectiveType === 'EXPENSE') balance -= row.amount;
  }

  return balance;
}

function toDaySummaries(
  dailyMap: Map<string, DailyBucket>,
  startBalance: number,
): DaySummary[] {
  let accumulatedBalance = startBalance;
  const result: DaySummary[] = [];

  for (const [dateKey, dayData] of dailyMap.entries()) {
    accumulatedBalance += dayData.income - dayData.expense + dayData.adjustment;

    result.push({
      date: dateKey,
      income: MoneyUtils.centsToDecimal(dayData.income),
      expense: MoneyUtils.centsToDecimal(dayData.expense),
      balance: MoneyUtils.centsToDecimal(accumulatedBalance),
      ...(dayData.adjustment !== 0
        ? { adjustment: MoneyUtils.centsToDecimal(dayData.adjustment) }
        : {}),
    });
  }

  return result;
}

export function buildDailySummary({
  opening,
  period,
  resolve,
  dateProvider,
  timezone,
  startDate,
  endDate,
  explicitStartBalance,
  adjustments = [],
}: BuildDailySummaryParams): DaySummary[] {
  const dailyMap = buildDailyBuckets({
    dateProvider,
    timezone,
    startDate,
    endDate,
  });
  accumulatePeriod({ dailyMap, period, resolve, dateProvider, timezone });
  for (const adjustment of adjustments) {
    const day = dailyMap.get(
      dateProvider.format(adjustment.date, 'YYYY-MM-DD', timezone),
    );
    if (day) day.adjustment += adjustment.delta;
  }
  const startBalance =
    explicitStartBalance ?? applyOpeningBalance(opening, resolve);

  return toDaySummaries(dailyMap, startBalance);
}

type BuildNetWorthEvolutionParams = Omit<
  BuildDailySummaryParams,
  'opening' | 'resolve' | 'explicitStartBalance'
> & { currentNetWorth: number };

export function buildNetWorthEvolution({
  currentNetWorth,
  ...params
}: BuildNetWorthEvolutionParams): DaySummary[] {
  return buildDailySummary({
    ...params,
    opening: [],
    resolve: resolveNetWorthType,
    explicitStartBalance:
      currentNetWorth -
      calculateNetPeriodEffect(params.period, resolveNetWorthType) -
      sumAdjustments(params.adjustments),
  });
}

const sumAdjustments = (adjustments: BalanceAdjustment[] = []): number =>
  adjustments.reduce((sum, adjustment) => sum + adjustment.delta, 0);

@Injectable()
export class BalanceEvolutionService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly cache: CacheProvider,
    private readonly workspaceTimezone: GetWorkspaceTimezoneService,
    private readonly dateProvider: DateProvider,
  ) {}

  async execute({
    workspaceId,
    period,
  }: Request): Promise<Either<Error, Response>> {
    const generation = await readLedgerGeneration(this.cache, workspaceId);
    const timezone = await this.workspaceTimezone.execute(workspaceId);
    const now = this.dateProvider.now();
    const localDay = this.dateProvider.format(now, 'YYYY-MM-DD', timezone);

    return readThrough({
      cache: this.cache,
      key: buildCacheKey({
        route: 'report:balance-evolution',
        version: CACHE_VERSION,
        workspaceId,
        generations: { ledger: generation },
        parts: [period, localDay],
      }),
      ttlSeconds: LEDGER_CACHE_TTL_SECONDS,
      load: () => this.evolve(workspaceId, period, now, timezone),
    });
  }

  private async evolve(
    workspaceId: string,
    period: Request['period'],
    now: Date,
    timezone: string,
  ): Promise<Either<Error, Response>> {
    const periodDays = period === '7d' ? 7 : 30;
    const startDate = this.dateProvider.startOfDay(
      this.dateProvider.add(now, -periodDays, 'day', timezone),
      timezone,
    );
    const endDate = this.dateProvider.endOfDay(now, timezone);

    const context: QueryContext = { workspaceId, startDate, endDate };

    const [
      generalPeriod,
      investmentPeriod,
      totalInvestedResult,
      totalGeneralBalance,
      netWorthPeriod,
      currentNetWorth,
      adjustments,
    ] = await Promise.all([
      this.queryPeriod(context, generalFilter),
      this.queryPeriod(context, investmentFilter),
      this.queryTotalInvested(workspaceId),
      this.queryTotalGeneralBalance(workspaceId),
      this.queryPeriod(context, netWorthFilter),
      this.queryCurrentNetWorth(workspaceId),
      this.queryAdjustments(context),
    ]);

    const generalAdjustments = adjustments.filter(
      (row) =>
        row.accountType === AccountType.CHECKING ||
        row.accountType === AccountType.CASH,
    );
    const investmentAdjustments = adjustments.filter(
      (row) => row.accountType === AccountType.INVESTMENT,
    );
    const netWorthAdjustments = adjustments.map((row) => ({
      ...row,
      delta:
        row.accountType === AccountType.CREDIT_CARD ? -row.delta : row.delta,
    }));

    const evolution = buildDailySummary({
      opening: [],
      period: generalPeriod,
      adjustments: generalAdjustments,
      resolve: resolveGeneralType,
      dateProvider: this.dateProvider,
      timezone,
      startDate,
      endDate,
      explicitStartBalance:
        totalGeneralBalance -
        calculateNetPeriodEffect(generalPeriod, resolveGeneralType) -
        sumAdjustments(generalAdjustments),
    });

    const investments = buildDailySummary({
      opening: [],
      period: investmentPeriod,
      adjustments: investmentAdjustments,
      resolve: resolveInvestmentType,
      dateProvider: this.dateProvider,
      timezone,
      startDate,
      endDate,
      explicitStartBalance:
        totalInvestedResult -
        calculateNetPeriodEffect(investmentPeriod, resolveInvestmentType) -
        sumAdjustments(investmentAdjustments),
    });

    const netWorth = buildNetWorthEvolution({
      period: netWorthPeriod,
      adjustments: netWorthAdjustments,
      currentNetWorth,
      dateProvider: this.dateProvider,
      timezone,
      startDate,
      endDate,
    });

    const totalInvested = MoneyUtils.centsToDecimal(totalInvestedResult);

    const response: Response = {
      evolution,
      investments,
      netWorth,
      totalInvested,
    };

    return right(response);
  }

  private async queryPeriod(
    context: QueryContext,
    filter: ReturnType<typeof and>,
  ): Promise<PeriodRow[]> {
    return await this.drizzle.db
      .select({
        ...selectFields,
        date: schema.transactions.date,
      })
      .from(schema.transactions)
      .innerJoin(
        schema.accounts,
        eq(schema.transactions.accountId, schema.accounts.id),
      )
      .leftJoin(
        destAccount,
        eq(schema.transactions.destinationAccountId, destAccount.id),
      )
      .where(
        and(
          eq(schema.transactions.workspaceId, context.workspaceId),
          isCompleted,
          gte(schema.transactions.date, context.startDate),
          lte(schema.transactions.date, context.endDate),
          filter,
        ),
      )
      .groupBy(schema.transactions.date, ...groupByFields);
  }

  private async queryAdjustments(context: QueryContext) {
    return await this.drizzle.db
      .select({
        date: schema.balanceAdjustments.createdAt,
        delta: schema.balanceAdjustments.deltaCents,
        accountType: schema.accounts.type,
      })
      .from(schema.balanceAdjustments)
      .innerJoin(
        schema.accounts,
        eq(schema.balanceAdjustments.accountId, schema.accounts.id),
      )
      .where(
        and(
          eq(schema.balanceAdjustments.workspaceId, context.workspaceId),
          eq(schema.accounts.workspaceId, context.workspaceId),
          gte(schema.balanceAdjustments.createdAt, context.startDate),
          lte(schema.balanceAdjustments.createdAt, context.endDate),
        ),
      );
  }

  private async queryTotalInvested(workspaceId: string): Promise<number> {
    const result = await this.drizzle.db
      .select({
        total: sql<number>`COALESCE(SUM(${schema.accounts.balance}), 0)`
          .mapWith(Number)
          .as('total_invested'),
      })
      .from(schema.accounts)
      .where(
        and(
          eq(schema.accounts.workspaceId, workspaceId),
          eq(schema.accounts.type, AccountType.INVESTMENT),
        ),
      );

    return result[0]?.total ?? 0;
  }

  private async queryCurrentNetWorth(workspaceId: string): Promise<number> {
    const result = await this.drizzle.db
      .select({
        total:
          sql<number>`COALESCE(SUM(CASE WHEN ${schema.accounts.type} = ${AccountType.CREDIT_CARD} THEN -${schema.accounts.balance} ELSE ${schema.accounts.balance} END), 0)`
            .mapWith(Number)
            .as('total_net_worth'),
      })
      .from(schema.accounts)
      .where(eq(schema.accounts.workspaceId, workspaceId));

    return result[0]?.total ?? 0;
  }

  private async queryTotalGeneralBalance(workspaceId: string): Promise<number> {
    const result = await this.drizzle.db
      .select({
        total: sql<number>`COALESCE(SUM(${schema.accounts.balance}), 0)`
          .mapWith(Number)
          .as('total_general'),
      })
      .from(schema.accounts)
      .where(
        and(
          eq(schema.accounts.workspaceId, workspaceId),
          sql`${schema.accounts.type} IN (${AccountType.CHECKING}, ${AccountType.CASH})`,
        ),
      );

    return result[0]?.total ?? 0;
  }
}
