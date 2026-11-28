import { RecurrenceFrequency } from '@constants/enums';
import { DEFAULT_TIMEZONE } from '@constants/timezone';
import {
  buildMonthPace,
  buildNormalPaceBand,
  expenseOccurrencesByDay,
  MonthPaceInput,
} from './MonthPace';
import { RecurringRuleSnapshot } from './MonthProjection';

function makeInput(overrides: Partial<MonthPaceInput> = {}): MonthPaceInput {
  return {
    month: '2026-11',
    daysInMonth: 30,
    today: 15,
    spentByDay: {},
    planTotalCents: 876_000,
    planSource: 'declared',
    fixedByDay: {},
    controlled: null,
    ...overrides,
  };
}

function makeRule(
  overrides: Partial<RecurringRuleSnapshot> = {},
): RecurringRuleSnapshot {
  return {
    id: 'rule-1',
    type: 'EXPENSE',
    categoryId: null,
    amount: 200_000,
    frequency: RecurrenceFrequency.MONTHLY,
    interval: 1,
    startDate: new Date('2026-10-05T15:00:00.000Z'),
    endDate: null,
    lastGenerated: null,
    materializedDates: [],
    timezone: DEFAULT_TIMEZONE,
    ...overrides,
  };
}

const nextMonth = (date: Date): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 5, 15));

describe('buildMonthPace', () => {
  it('returns one entry per day of the month', () => {
    const pace = buildMonthPace(makeInput());

    expect(pace.days).toHaveLength(30);
    expect(pace.days[0].day).toBe(1);
    expect(pace.days[29].day).toBe(30);
  });

  it('accumulates spend up to today and leaves later days null', () => {
    const pace = buildMonthPace(
      makeInput({ spentByDay: { 1: 1_000, 3: 500, 15: 250 } }),
    );

    expect(pace.days[0].spentCents).toBe(1_000);
    expect(pace.days[1].spentCents).toBe(1_000);
    expect(pace.days[2].spentCents).toBe(1_500);
    expect(pace.days[14].spentCents).toBe(1_750);
    expect(pace.days[15].spentCents).toBeNull();
    expect(pace.days[29].spentCents).toBeNull();
  });

  it('reports zero spend before the first expense', () => {
    const pace = buildMonthPace(makeInput({ spentByDay: { 4: 100 } }));

    expect(pace.days[0].spentCents).toBe(0);
  });

  it('folds spend dated after today into today', () => {
    const pace = buildMonthPace(makeInput({ spentByDay: { 10: 100, 20: 50 } }));

    expect(pace.days[14].spentCents).toBe(150);
  });

  it('keeps every spent value null in a future month', () => {
    const pace = buildMonthPace(
      makeInput({ today: 0, spentByDay: { 3: 100 } }),
    );

    expect(pace.days.every((entry) => entry.spentCents === null)).toBe(true);
  });

  it('ends the plan exactly at the plan total', () => {
    const pace = buildMonthPace(makeInput({ planTotalCents: 100_007 }));

    expect(pace.days[29].planCents).toBe(100_007);
  });

  it('puts the remainder cents on the last day', () => {
    const pace = buildMonthPace(
      makeInput({ daysInMonth: 3, today: 3, planTotalCents: 10 }),
    );

    expect(pace.days.map((entry) => entry.planCents)).toEqual([3, 6, 10]);
  });

  it('makes the plan jump on the day of a fixed bill', () => {
    const pace = buildMonthPace(
      makeInput({ planTotalCents: 300_000, fixedByDay: { 5: 200_000 } }),
    );
    const variableDaily = 100_000 / 30;

    expect(pace.days[4].planCents! - pace.days[3].planCents!).toBeGreaterThan(
      200_000,
    );
    expect(pace.days[1].planCents! - pace.days[0].planCents!).toBeLessThan(
      variableDaily + 1,
    );
  });

  it('caps fixed bills at the plan total', () => {
    const pace = buildMonthPace(
      makeInput({
        planTotalCents: 150_000,
        fixedByDay: { 5: 200_000, 10: 100_000 },
      }),
    );

    expect(pace.days[3].planCents).toBe(0);
    expect(pace.days[4].planCents).toBe(150_000);
    expect(pace.days[29].planCents).toBe(150_000);
  });

  it('nulls every plan field without a budget', () => {
    const pace = buildMonthPace(
      makeInput({ planTotalCents: null, planSource: null }),
    );

    expect(pace.planTotalCents).toBeNull();
    expect(pace.planSource).toBeNull();
    expect(pace.days.every((entry) => entry.planCents === null)).toBe(true);
  });
});

describe('buildMonthPace plan source', () => {
  it('carries the provisional source through', () => {
    const pace = buildMonthPace(makeInput({ planSource: 'provisional' }));

    expect(pace.planSource).toBe('provisional');
  });
});

describe('expenseOccurrencesByDay', () => {
  const month = {
    start: new Date('2026-11-01T03:00:00.000Z'),
    end: new Date('2026-12-01T02:59:59.999Z'),
  };
  const dayOf = (date: Date): number => date.getUTCDate();

  it('places a monthly rule on its own day', () => {
    const byDay = expenseOccurrencesByDay({
      rules: [makeRule()],
      month,
      nextOccurrence: (date) => nextMonth(date),
      dayOf,
    });

    expect(byDay).toEqual({ 5: 200_000 });
  });

  it('ignores income rules', () => {
    const byDay = expenseOccurrencesByDay({
      rules: [makeRule({ type: 'INCOME' })],
      month,
      nextOccurrence: (date) => nextMonth(date),
      dayOf,
    });

    expect(byDay).toEqual({});
  });

  it('stops at the rule end date', () => {
    const byDay = expenseOccurrencesByDay({
      rules: [makeRule({ endDate: new Date('2026-10-31T00:00:00.000Z') })],
      month,
      nextOccurrence: (date) => nextMonth(date),
      dayOf,
    });

    expect(byDay).toEqual({});
  });
});

describe('buildNormalPaceBand', () => {
  it('returns null band and null normalPace when 0 prior months have completed expenses', () => {
    const result = buildNormalPaceBand({
      daysInMonth: 30,
      priorMonthRows: [],
    });

    expect(result).toBeNull();

    const pace = buildMonthPace(makeInput({ priorMonthRows: [] }));
    expect(pace.normalPace).toBeNull();
    expect(
      pace.days.every(
        (day) =>
          day.normalMinCents === null &&
          day.normalMaxCents === null &&
          day.normalMidCents === null,
      ),
    ).toBe(true);
  });

  it('returns null band and null normalPace when only 1 prior month has completed expenses', () => {
    const priorMonthRows = [
      { month: '2026-10', day: 5, totalCents: 10_000 },
      { month: '2026-10', day: 15, totalCents: 20_000 },
    ];

    expect(buildNormalPaceBand({ daysInMonth: 30, priorMonthRows })).toBeNull();

    const pace = buildMonthPace(makeInput({ priorMonthRows }));
    expect(pace.normalPace).toBeNull();
    expect(pace.days[14].normalMidCents).toBeNull();
  });

  it('builds min, max, mid and negative delta when 2 active prior months exist and spend is below normal', () => {
    const priorMonthRows = [
      { month: '2026-09', day: 1, totalCents: 10_000 },
      { month: '2026-09', day: 10, totalCents: 20_000 },
      { month: '2026-10', day: 1, totalCents: 20_000 },
      { month: '2026-10', day: 10, totalCents: 40_000 },
    ];

    const pace = buildMonthPace(
      makeInput({
        daysInMonth: 30,
        today: 10,
        spentByDay: { 5: 35_000 },
        priorMonthRows,
      }),
    );

    expect(pace.days[0].normalMinCents).toBe(10_000);
    expect(pace.days[0].normalMaxCents).toBe(20_000);
    expect(pace.days[0].normalMidCents).toBe(15_000);

    expect(pace.days[9].normalMinCents).toBe(30_000);
    expect(pace.days[9].normalMaxCents).toBe(60_000);
    expect(pace.days[9].normalMidCents).toBe(45_000);

    expect(pace.normalPace).toEqual({
      basisMonths: 2,
      normalMidTodayCents: 45_000,
      deltaCents: -10_000,
    });
  });

  it('builds 3-month mean and positive delta when spend is above normal', () => {
    const priorMonthRows = [
      { month: '2026-08', day: 5, totalCents: 10_000 },
      { month: '2026-09', day: 5, totalCents: 20_000 },
      { month: '2026-10', day: 5, totalCents: 30_000 },
    ];

    const pace = buildMonthPace(
      makeInput({
        daysInMonth: 30,
        today: 10,
        spentByDay: { 3: 25_000 },
        priorMonthRows,
      }),
    );

    expect(pace.days[4].normalMinCents).toBe(10_000);
    expect(pace.days[4].normalMaxCents).toBe(30_000);
    expect(pace.days[4].normalMidCents).toBe(20_000);
    expect(pace.normalPace).toEqual({
      basisMonths: 3,
      normalMidTodayCents: 20_000,
      deltaCents: 5_000,
    });
  });

  it('clamps shorter Feb (28 days) cleanly into March (31 days) so cumulative totals stay monotonic through day 31', () => {
    const priorMonthRows = [
      { month: '2026-01', day: 15, totalCents: 10_000 },
      { month: '2026-01', day: 31, totalCents: 5_000 },
      { month: '2026-02', day: 28, totalCents: 12_000 },
    ];

    const pace = buildMonthPace(
      makeInput({
        month: '2026-03',
        daysInMonth: 31,
        today: 31,
        spentByDay: { 10: 14_000 },
        priorMonthRows,
      }),
    );

    expect(pace.days).toHaveLength(31);
    expect(pace.days[27].normalMinCents).toBe(10_000);
    expect(pace.days[27].normalMaxCents).toBe(12_000);
    expect(pace.days[27].normalMidCents).toBe(11_000);
    expect(pace.days[29].normalMinCents).toBe(10_000);
    expect(pace.days[29].normalMaxCents).toBe(12_000);
    expect(pace.days[30].normalMinCents).toBe(12_000);
    expect(pace.days[30].normalMaxCents).toBe(15_000);
    expect(pace.days[30].normalMidCents).toBe(13_500);

    for (let i = 1; i < pace.days.length; i++) {
      expect(pace.days[i].normalMinCents!).toBeGreaterThanOrEqual(
        pace.days[i - 1].normalMinCents!,
      );
      expect(pace.days[i].normalMidCents!).toBeGreaterThanOrEqual(
        pace.days[i - 1].normalMidCents!,
      );
      expect(pace.days[i].normalMaxCents!).toBeGreaterThanOrEqual(
        pace.days[i - 1].normalMaxCents!,
      );
    }
  });

  it('folds days beyond daysInMonth (e.g. Jan 31 into Feb 28) into the last day', () => {
    const priorMonthRows = [
      { month: '2025-12', day: 31, totalCents: 10_000 },
      { month: '2026-01', day: 30, totalCents: 20_000 },
    ];

    const pace = buildMonthPace(
      makeInput({
        month: '2026-02',
        daysInMonth: 28,
        today: 28,
        spentByDay: {},
        priorMonthRows,
      }),
    );

    expect(pace.days[26].normalMidCents).toBe(0);
    expect(pace.days[27].normalMinCents).toBe(10_000);
    expect(pace.days[27].normalMaxCents).toBe(20_000);
    expect(pace.days[27].normalMidCents).toBe(15_000);
  });
});
