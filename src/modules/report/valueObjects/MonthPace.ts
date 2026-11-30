import { RecurringRuleSnapshot } from '@modules/report/valueObjects/MonthProjection';

export type MonthPaceDay = {
  day: number;
  spentCents: number | null;
  planCents: number | null;
  controlledSpentCents: number | null;
  controlledPlanCents: number | null;
  normalMinCents: number | null;
  normalMaxCents: number | null;
  normalMidCents: number | null;
};

export type MonthPlanSource = 'declared' | 'suggested' | 'provisional';

export type NormalPaceMonthDay = {
  month: string;
  day: number;
  totalCents: number;
};

export type NormalPaceBandDay = {
  normalMinCents: number;
  normalMaxCents: number;
  normalMidCents: number;
};

export type NormalPaceBand = {
  basisMonths: number;
  days: NormalPaceBandDay[];
};

export type NormalPaceSummary = {
  basisMonths: number;
  normalMidTodayCents: number | null;
  deltaCents: number | null;
};

export type MonthPace = {
  month: string;
  daysInMonth: number;
  today: number;
  planTotalCents: number | null;
  planSource: MonthPlanSource | null;
  controlledPlanTotalCents: number | null;
  normalPace: NormalPaceSummary | null;
  days: MonthPaceDay[];
};

export type ControlledPace = {
  planTotalCents: number;
  spentByDay: Record<number, number>;
  fixedByDay: Record<number, number>;
};

export type MonthPaceInput = {
  month: string;
  daysInMonth: number;
  today: number;
  spentByDay: Record<number, number>;
  planTotalCents: number | null;
  planSource: MonthPlanSource | null;
  fixedByDay: Record<number, number>;
  controlled: ControlledPace | null;
  priorMonthRows?: NormalPaceMonthDay[];
};

export type ExpenseOccurrencesInput = {
  rules: RecurringRuleSnapshot[];
  month: { start: Date; end: Date };
  nextOccurrence: (date: Date, rule: RecurringRuleSnapshot) => Date;
  dayOf: (date: Date) => number;
};

const days = (count: number): number[] =>
  Array.from({ length: count }, (_, index) => index + 1);

export function expenseOccurrencesByDay({
  rules,
  month,
  nextOccurrence,
  dayOf,
}: ExpenseOccurrencesInput): Record<number, number> {
  const byDay: Record<number, number> = {};

  for (const rule of rules.filter(({ type }) => type === 'EXPENSE')) {
    let cursor = rule.startDate;

    while (cursor.getTime() <= month.end.getTime()) {
      if (rule.endDate && cursor.getTime() > rule.endDate.getTime()) break;
      if (cursor.getTime() >= month.start.getTime()) {
        const day = dayOf(cursor);
        byDay[day] = (byDay[day] ?? 0) + rule.amount;
      }
      cursor = nextOccurrence(cursor, rule);
    }
  }

  return byDay;
}

type SpentCurveInput = {
  today: number;
  daysInMonth: number;
  spentByDay: Record<number, number>;
};

type PlanCurveInput = {
  daysInMonth: number;
  fixedByDay: Record<number, number>;
};

function cumulativeSpent({
  today,
  daysInMonth,
  spentByDay,
}: SpentCurveInput): Array<number | null> {
  const perDay = new Array<number>(daysInMonth + 1).fill(0);

  for (const [key, amount] of Object.entries(spentByDay)) {
    perDay[Math.min(Number(key), Math.max(today, 1))] += amount;
  }

  let total = 0;
  return days(daysInMonth).map((day) => {
    if (day > today) return null;
    total += perDay[day];
    return total;
  });
}

function cumulativePlan(
  { daysInMonth, fixedByDay }: PlanCurveInput,
  planTotalCents: number,
): number[] {
  let fixedLeft = planTotalCents;
  const fixed = days(daysInMonth).map((day) => {
    const amount = Math.min(fixedByDay[day] ?? 0, fixedLeft);
    fixedLeft -= amount;
    return amount;
  });
  const variableTotal = fixedLeft;
  const variableShare = Math.floor(variableTotal / daysInMonth);
  const remainder = variableTotal - variableShare * daysInMonth;

  let total = 0;
  return days(daysInMonth).map((day) => {
    total += fixed[day - 1] + variableShare;
    if (day === daysInMonth) total += remainder;
    return total;
  });
}

const MIN_NORMAL_PACE_BASIS_MONTHS = 2;

export type NormalPaceBandInput = {
  daysInMonth: number;
  priorMonthRows: NormalPaceMonthDay[];
};

function cumulativePriorMonth(
  daysInMonth: number,
  dailyCents: Map<number, number>,
): number[] {
  const perDay = new Array<number>(daysInMonth + 1).fill(0);

  for (const [day, amount] of dailyCents) {
    const clampedDay = Math.min(Math.max(day, 1), daysInMonth);
    perDay[clampedDay] += amount;
  }

  let total = 0;
  return days(daysInMonth).map((day) => {
    total += perDay[day];
    return total;
  });
}

export function buildNormalPaceBand({
  daysInMonth,
  priorMonthRows,
}: NormalPaceBandInput): NormalPaceBand | null {
  const byMonth = new Map<string, Map<number, number>>();

  for (const row of priorMonthRows) {
    if (row.totalCents <= 0) continue;
    const monthDays = byMonth.get(row.month) ?? new Map<number, number>();
    monthDays.set(row.day, (monthDays.get(row.day) ?? 0) + row.totalCents);
    byMonth.set(row.month, monthDays);
  }

  const curves = [...byMonth.values()].map((daily) =>
    cumulativePriorMonth(daysInMonth, daily),
  );
  if (curves.length < MIN_NORMAL_PACE_BASIS_MONTHS) return null;

  const bandDays = days(daysInMonth).map((day) => {
    const values = curves.map((curve) => curve[day - 1]);
    const sum = values.reduce((acc, value) => acc + value, 0);
    return {
      normalMinCents: Math.min(...values),
      normalMaxCents: Math.max(...values),
      normalMidCents: Math.round(sum / values.length),
    };
  });

  return {
    basisMonths: curves.length,
    days: bandDays,
  };
}

function summarizeNormalPace(
  band: NormalPaceBand | null,
  spent: Array<number | null>,
  today: number,
): NormalPaceSummary | null {
  if (band === null) return null;
  if (today < 1) {
    return {
      basisMonths: band.basisMonths,
      normalMidTodayCents: null,
      deltaCents: null,
    };
  }

  const spentTodayCents = spent[today - 1];
  const normalMidTodayCents = band.days[today - 1].normalMidCents;
  return {
    basisMonths: band.basisMonths,
    normalMidTodayCents,
    deltaCents:
      spentTodayCents === null ? null : spentTodayCents - normalMidTodayCents,
  };
}

export function buildMonthPace(input: MonthPaceInput): MonthPace {
  const {
    month,
    daysInMonth,
    today,
    planTotalCents,
    planSource,
    controlled,
    priorMonthRows = [],
  } = input;
  const spent = cumulativeSpent(input);
  const plan =
    planTotalCents === null ? null : cumulativePlan(input, planTotalCents);
  const controlledSpent =
    controlled === null
      ? null
      : cumulativeSpent({
          today,
          daysInMonth,
          spentByDay: controlled.spentByDay,
        });
  const controlledPlan =
    controlled === null
      ? null
      : cumulativePlan(
          { daysInMonth, fixedByDay: controlled.fixedByDay },
          controlled.planTotalCents,
        );
  const normalBand = buildNormalPaceBand({ daysInMonth, priorMonthRows });

  return {
    month,
    daysInMonth,
    today,
    planTotalCents,
    planSource,
    controlledPlanTotalCents: controlled?.planTotalCents ?? null,
    normalPace: summarizeNormalPace(normalBand, spent, today),
    days: days(daysInMonth).map((day) => ({
      day,
      spentCents: spent[day - 1],
      planCents: plan === null ? null : plan[day - 1],
      controlledSpentCents:
        controlledSpent === null ? null : controlledSpent[day - 1],
      controlledPlanCents:
        controlledPlan === null ? null : controlledPlan[day - 1],
      normalMinCents:
        normalBand === null ? null : normalBand.days[day - 1].normalMinCents,
      normalMaxCents:
        normalBand === null ? null : normalBand.days[day - 1].normalMaxCents,
      normalMidCents:
        normalBand === null ? null : normalBand.days[day - 1].normalMidCents,
    })),
  };
}
