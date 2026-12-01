import { type BudgetMode } from '@constants/enums';
import { projectMonthEnd } from '@modules/report/valueObjects/MonthProjection';
import type {
  MonthProjection,
  RecurringRuleSnapshot,
} from '@modules/report/valueObjects/MonthProjection';
import type {
  LedgerMonth,
  PlainExpense,
} from '@modules/report/valueObjects/ProjectionRules';
import type { PeriodTotals } from '@modules/report/valueObjects/MonthSummary';
import type { ProjectedCardInvoices } from '@modules/report/services/project-card-invoices.service';
import { nextOccurrenceAfter } from '@utils/installmentSchedule';
import { addZoned, formatZoned, type ZonedFormat } from '@utils/zonedCalendar';

const MAX_OCCURRENCE_STEPS = 1000;

export type HorizonMonthWindow = {
  key: string;
  start: Date;
  end: Date;
  days: number;
};

export type PlanSnapshot = {
  monthlyIncomeCents: number | null;
  targetCents: number;
  mode: BudgetMode;
};

export type BudgetSnapshotResolution = {
  monthKey: string;
  snapshot: PlanSnapshot | null;
};

export type PendingInstallment = {
  date: Date;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  recurringId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
};

export type HorizonMonthInstallment = {
  date: string;
  amountCents: number;
  type: 'INCOME' | 'EXPENSE';
  recurringId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
};

export type HorizonBundle = {
  months: HorizonMonthWindow[];
  asOf: Date;
  timezone: string;
  openingBalanceCents: number;
  overdueCashExpenseCents: number;
  cardInvoices: ProjectedCardInvoices;
  ledger: LedgerMonth[];
  recurringRules: RecurringRuleSnapshot[];
  pendingInstallments: PendingInstallment[];
  budgetSnapshots: BudgetSnapshotResolution[];
};

export type HorizonMonthPlan =
  | { exists: false }
  | {
      exists: true;
      monthlyIncomeCents: number | null;
      targetCents: number;
      mode: BudgetMode;
    };

export type HorizonMonth = {
  key: string;
  status: 'ok' | 'insufficient';
  inflowCents: number;
  outflowCents: number;
  netCents: number;
  shortfallCents: number;
  endBalanceCents: number;
  sources: {
    realized: PeriodTotals;
    scheduled: PeriodTotals;
    recurringNotYetGenerated: PeriodTotals;
    fixedBillsDueCents: number;
    variableRemainingCents: number;
    cardInvoicesDueCents: number;
  };
  pendingInstallments: HorizonMonthInstallment[];
  plan: HorizonMonthPlan;
  hasHistory: boolean;
  basisMonths: number;
};

export type HorizonProjection = {
  openingBalanceCents: number;
  months: HorizonMonth[];
};

type ProjectMonthRequest = {
  month: HorizonMonthWindow;
  asOf: Date;
  timezone: string;
  realized: PeriodTotals;
  ledger: LedgerMonth[];
  recurringRules: RecurringRuleSnapshot[];
  overdueCashExpenseCents?: number;
  scheduledExpenseAdjustmentCents?: number;
  excludeCardRecurring?: boolean;
  cardInvoiceExpenses?: PlainExpense[];
};

const pureDateAdder = {
  add(
    date: Date,
    amount: number,
    unit: 'day' | 'month' | 'year',
    timezone: string,
  ): Date {
    return addZoned(date, amount, unit, timezone);
  },
  format(date: Date, formatString: ZonedFormat, timezone: string): string {
    return formatZoned(date, formatString, timezone);
  },
};

const stepOccurrence = (date: Date, rule: RecurringRuleSnapshot): Date =>
  nextOccurrenceAfter(
    {
      startDate: rule.startDate,
      frequency: rule.frequency,
      interval: rule.interval,
      timezone: rule.timezone,
    },
    date,
    pureDateAdder,
  );

const localMonthKey = (instant: Date, timezone: string): string =>
  formatZoned(instant, 'YYYY-MM', timezone);

const localDayOfMonth = (instant: Date, timezone: string): number =>
  Number(formatZoned(instant, 'D', timezone));

const localDate = (instant: Date, timezone: string): string =>
  formatZoned(instant, 'YYYY-MM-DD', timezone);

const groupInstallmentsByMonth = (
  rows: PendingInstallment[],
  timezone: string,
): Map<string, HorizonMonthInstallment[]> => {
  const groups = new Map<string, HorizonMonthInstallment[]>();

  for (const row of rows) {
    const key = localMonthKey(row.date, timezone);
    const group = groups.get(key) ?? [];
    group.push({
      date: localDate(row.date, timezone),
      amountCents: row.amount,
      type: row.type,
      recurringId: row.recurringId,
      installmentNumber: row.installmentNumber,
      installmentCount: row.installmentCount,
    });
    groups.set(key, group);
  }

  return groups;
};

export const projectMonth = ({
  month,
  asOf,
  timezone,
  realized,
  ledger,
  recurringRules,
  overdueCashExpenseCents,
  scheduledExpenseAdjustmentCents,
  excludeCardRecurring,
  cardInvoiceExpenses,
}: ProjectMonthRequest): MonthProjection =>
  projectMonthEnd({
    month,
    dayOfMonth:
      month.key === localMonthKey(asOf, timezone)
        ? localDayOfMonth(asOf, timezone)
        : 0,
    realized,
    ledger,
    recurringRules,
    overdueCashExpenseCents,
    scheduledExpenseAdjustmentCents,
    excludeCardRecurring,
    cardInvoiceExpenses,
    nextOccurrence: stepOccurrence,
  });

const isWithinMonth = (date: Date, month: HorizonMonthWindow): boolean =>
  date.getTime() >= month.start.getTime() &&
  date.getTime() <= month.end.getTime();

const isMaterializedInMonth = (
  rule: RecurringRuleSnapshot,
  month: HorizonMonthWindow,
): boolean => rule.materializedDates.some((date) => isWithinMonth(date, month));

const ruleOccursInMonth = (
  rule: RecurringRuleSnapshot,
  month: HorizonMonthWindow,
): boolean => {
  if (isMaterializedInMonth(rule, month)) return true;

  let cursor = rule.startDate;

  for (let step = 0; step < MAX_OCCURRENCE_STEPS; step++) {
    if (cursor.getTime() > month.end.getTime()) return false;
    if (rule.endDate !== null && cursor.getTime() > rule.endDate.getTime()) {
      return false;
    }
    if (isWithinMonth(cursor, month)) return true;
    cursor = stepOccurrence(cursor, rule);
  }

  return false;
};

const hasLedgerActivity = (entry: LedgerMonth | undefined): boolean =>
  entry !== undefined &&
  (entry.totalIncome > 0 ||
    entry.totalExpense > 0 ||
    entry.pending.totalIncome > 0 ||
    entry.pending.totalExpense > 0);

const findLedgerMonth = (
  ledger: LedgerMonth[],
  key: string,
): LedgerMonth | undefined => ledger.find((entry) => entry.key === key);

const findPlan = (
  snapshots: BudgetSnapshotResolution[],
  key: string,
): PlanSnapshot | null =>
  snapshots.find((entry) => entry.monthKey === key)?.snapshot ?? null;

const toPlan = (snapshot: PlanSnapshot | null): HorizonMonthPlan =>
  snapshot === null
    ? { exists: false }
    : {
        exists: true,
        monthlyIncomeCents: snapshot.monthlyIncomeCents,
        targetCents: snapshot.targetCents,
        mode: snapshot.mode,
      };

type MonthSource = {
  month: HorizonMonthWindow;
  current: boolean;
  priorInsufficient: boolean;
  realized: PeriodTotals;
  ledgerEntry: LedgerMonth | undefined;
  installments: HorizonMonthInstallment[];
  plan: PlanSnapshot | null;
  projection: MonthProjection;
  cardInvoicesDueCents: number;
};

const isInsufficient = (
  source: MonthSource,
  recurringRules: RecurringRuleSnapshot[],
): boolean => {
  if (source.priorInsufficient) return true;
  if (source.current) return false;
  if (source.cardInvoicesDueCents > 0) return false;
  if (source.projection.hasHistory) return false;
  if (hasLedgerActivity(source.ledgerEntry)) return false;
  if (source.plan !== null) return false;

  return !recurringRules.some((rule) => ruleOccursInMonth(rule, source.month));
};

const buildMonth = (
  source: MonthSource,
  recurringRules: RecurringRuleSnapshot[],
  endBalanceCents: number,
): HorizonMonth => {
  const { projection } = source;
  const inflowCents = projection.expectedIncome;
  const outflowCents = projection.expectedExpense + source.cardInvoicesDueCents;
  const netCents = inflowCents - outflowCents;
  const insufficient = isInsufficient(source, recurringRules);

  return {
    key: source.month.key,
    status: insufficient ? 'insufficient' : 'ok',
    inflowCents,
    outflowCents,
    netCents,
    shortfallCents: insufficient ? 0 : Math.max(0, -netCents),
    endBalanceCents,
    sources: {
      realized: source.realized,
      scheduled: projection.scheduled,
      recurringNotYetGenerated: projection.recurringNotYetGenerated,
      fixedBillsDueCents: projection.fixedBillsDue,
      variableRemainingCents: projection.variableRemaining,
      cardInvoicesDueCents: source.cardInvoicesDueCents,
    },
    pendingInstallments: source.installments,
    plan: toPlan(source.plan),
    hasHistory: projection.hasHistory,
    basisMonths: projection.basisMonths,
  };
};

const postAnchorDeltaCents = (
  projection: MonthProjection,
  realized: PeriodTotals,
): number =>
  projection.expectedIncome -
  realized.totalIncome -
  (projection.expectedExpense - realized.totalExpense);

export const projectHorizon = (bundle: HorizonBundle): HorizonProjection => {
  const currentMonthKey = localMonthKey(bundle.asOf, bundle.timezone);
  const installmentsByMonth = groupInstallmentsByMonth(
    bundle.pendingInstallments,
    bundle.timezone,
  );
  const months: HorizonMonth[] = [];
  let endBalanceCents = bundle.openingBalanceCents;

  for (const month of bundle.months) {
    const ledgerEntry = findLedgerMonth(bundle.ledger, month.key);
    const cardInvoicesDueCents = bundle.cardInvoices.due[month.key] ?? 0;
    const realized: PeriodTotals = {
      totalIncome: ledgerEntry?.totalIncome ?? 0,
      totalExpense:
        (ledgerEntry?.totalExpense ?? 0) -
        (ledgerEntry?.completedCardExpense ?? 0) +
        (ledgerEntry?.completedCardPayment ?? 0),
    };
    const projection = projectMonth({
      month,
      asOf: bundle.asOf,
      timezone: bundle.timezone,
      realized,
      ledger: bundle.ledger,
      recurringRules: bundle.recurringRules,
      overdueCashExpenseCents:
        month.key === currentMonthKey ? bundle.overdueCashExpenseCents : 0,
      scheduledExpenseAdjustmentCents: -(ledgerEntry?.pendingCardExpense ?? 0),
      excludeCardRecurring: true,
      cardInvoiceExpenses: bundle.cardInvoices.bills[month.key] ?? [],
    });

    endBalanceCents +=
      postAnchorDeltaCents(projection, realized) - cardInvoicesDueCents;
    months.push(
      buildMonth(
        {
          month,
          current: month.key === currentMonthKey,
          priorInsufficient: months.at(-1)?.status === 'insufficient',
          realized,
          ledgerEntry,
          installments: installmentsByMonth.get(month.key) ?? [],
          plan: findPlan(bundle.budgetSnapshots, month.key),
          projection,
          cardInvoicesDueCents,
        },
        bundle.recurringRules,
        endBalanceCents,
      ),
    );
  }

  return { openingBalanceCents: bundle.openingBalanceCents, months };
};
