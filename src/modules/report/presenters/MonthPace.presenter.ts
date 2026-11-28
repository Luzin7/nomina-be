import { MonthPace } from '@modules/report/valueObjects/MonthPace';

export class MonthPacePresenter {
  static toHTTP(pace: MonthPace) {
    return {
      month: pace.month,
      daysInMonth: pace.daysInMonth,
      today: pace.today,
      planTotalCents: pace.planTotalCents,
      planSource: pace.planSource,
      controlledPlanTotalCents: pace.controlledPlanTotalCents,
      normalPace: pace.normalPace,
      days: pace.days.map(
        ({
          day,
          spentCents,
          planCents,
          controlledSpentCents,
          controlledPlanCents,
          normalMinCents,
          normalMaxCents,
          normalMidCents,
        }) => ({
          day,
          spentCents,
          planCents,
          controlledSpentCents,
          controlledPlanCents,
          normalMinCents,
          normalMaxCents,
          normalMidCents,
        }),
      ),
    };
  }
}
