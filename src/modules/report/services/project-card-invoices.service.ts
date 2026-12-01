import { AccountType, isValidDueDay } from '@constants/enums';
import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import type { AnyAccount } from '@modules/account/entities/types';
import { CardInvoiceRepository } from '@modules/account/repositories/contracts/CardInvoiceRepository';
import { cardInvoiceWindowOf } from '@modules/account/valueObjects/CardInvoiceWindow';
import { InvoiceCalendar } from '@modules/account/valueObjects/InvoiceCalendar';
import { buildInvoiceStatementFromTotals } from '@modules/account/valueObjects/InvoiceStatement';
import { Injectable } from '@nestjs/common';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import type { RecurringRuleSnapshot } from '@modules/report/valueObjects/MonthProjection';
import type { PlainExpense } from '@modules/report/valueObjects/ProjectionRules';
import { nextOccurrenceAfter } from '@utils/installmentSchedule';
import { walkOccurrences } from '@utils/recurrenceWalk';

type Input = {
  workspaceId: string;
  accounts: AnyAccount[];
  months: { key: string }[];
  timezone: string;
  today: string;
  recurringRules: RecurringRuleSnapshot[];
};

export type ProjectedCardInvoices = {
  due: Record<string, number>;
  posted: Record<string, number>;
  pending: Record<string, number>;
  recurring: Record<string, number>;
  bills: Record<string, PlainExpense[]>;
};

const add = (
  map: Record<string, number>,
  key: string,
  amount: number,
): void => {
  map[key] = (map[key] ?? 0) + amount;
};

const usesCash = (card: CreditCard, accounts: AnyAccount[]): boolean => {
  if (!card.autoPayEnabled) return true;
  const source = accounts.find(
    (account) => account.id === card.autoPaySourceAccountId,
  );
  if (!source) return true;
  return (
    source.type === AccountType.CHECKING || source.type === AccountType.CASH
  );
};

@Injectable()
export class ProjectCardInvoicesService {
  constructor(
    private readonly invoices: CardInvoiceRepository,
    private readonly dateProvider: DateProvider,
  ) {}

  async execute({
    workspaceId,
    accounts,
    months,
    timezone,
    today,
    recurringRules,
  }: Input): Promise<ProjectedCardInvoices> {
    const cards = accounts.filter(
      (account): account is CreditCard =>
        account instanceof CreditCard &&
        isValidDueDay(account.dueDay) &&
        usesCash(account, accounts),
    );
    const due: ProjectedCardInvoices = {
      due: {},
      posted: {},
      pending: {},
      recurring: {},
      bills: {},
    };
    if (cards.length === 0 || months.length === 0) return due;

    const windows = cards.flatMap((card) => {
      const calendar = new InvoiceCalendar({
        dueDay: card.dueDay!,
        closingDaysBeforeDue: card.closingDaysBeforeDue,
      });
      return months.map(({ key }, index) => {
        const window = cardInvoiceWindowOf({
          card,
          calendar,
          key,
          today,
          timezone,
        });
        return {
          ...window,
          pendingStart: index === 0 ? '0001-01-01' : window.periodStart,
          includeDetails: true,
        };
      });
    });
    const totals = await this.invoices.findTotals(workspaceId, windows);
    for (let cardIndex = 0; cardIndex < cards.length; cardIndex++) {
      let previous = 0n;
      let previousCombined = 0n;
      let cumulativePending = 0n;
      let cumulativeRecurring = 0n;
      const cardRecurring: Record<string, number> = {};
      this.addRecurring({
        card: cards[cardIndex],
        months,
        timezone,
        recurringRules,
        due: cardRecurring,
        bills: due.bills,
      });
      for (let monthIndex = 0; monthIndex < months.length; monthIndex++) {
        const invoice = totals[cardIndex * months.length + monthIndex];
        const statement = buildInvoiceStatementFromTotals(invoice);
        const remaining = statement.remaining;
        const increment = remaining > previous ? remaining - previous : 0n;
        const key = months[monthIndex].key;
        add(due.posted, key, Number(increment));
        add(due.pending, key, Number(invoice.pendingCharges));
        for (const detail of invoice.expenseDetails ?? []) {
          if (
            detail.date <
            windows[cardIndex * months.length + monthIndex].periodStart
          )
            continue;
          if (
            detail.date.slice(0, 7) === key &&
            !detail.recurring &&
            !detail.installment
          )
            continue;
          (due.bills[key] ??= []).push({
            day: Number(detail.date.slice(8, 10)),
            categoryId: detail.categoryId,
            amount: Number(detail.amount),
            pending: true,
          });
        }
        add(due.recurring, key, cardRecurring[key] ?? 0);
        cumulativePending += invoice.pendingCharges;
        cumulativeRecurring += BigInt(cardRecurring[key] ?? 0);
        const combined =
          statement.total -
          invoice.paymentsAfterClosing +
          cumulativePending +
          cumulativeRecurring;
        const combinedDue = combined > 0n ? combined : 0n;
        add(
          due.due,
          key,
          Number(
            combinedDue > previousCombined
              ? combinedDue - previousCombined
              : 0n,
          ),
        );
        if (combinedDue > previousCombined) previousCombined = combinedDue;
        if (remaining > previous) previous = remaining;
      }
    }
    return due;
  }

  private addRecurring({
    card,
    months,
    timezone,
    recurringRules,
    due,
    bills,
  }: {
    card: CreditCard;
    months: { key: string }[];
    timezone: string;
    recurringRules: RecurringRuleSnapshot[];
    due: Record<string, number>;
    bills: Record<string, PlainExpense[]>;
  }): void {
    const calendar = new InvoiceCalendar({
      dueDay: card.dueDay!,
      closingDaysBeforeDue: card.closingDaysBeforeDue,
    });
    const from = this.dateProvider.startOfDay(
      calendar.bounds(months[0].key).periodStart,
      timezone,
    );
    const until = this.dateProvider.endOfDay(
      calendar.bounds(months[months.length - 1].key).periodEnd,
      timezone,
    );
    const keys = new Set(months.map((month) => month.key));
    for (const rule of recurringRules) {
      if (rule.accountId !== card.id || rule.type !== 'EXPENSE') continue;
      const occurrences = walkOccurrences({
        rule,
        from,
        until,
        nextOccurrence: (date) =>
          nextOccurrenceAfter(
            {
              startDate: rule.startDate,
              frequency: rule.frequency,
              interval: rule.interval,
              timezone,
            },
            date,
            this.dateProvider,
          ),
      });
      for (const date of occurrences) {
        const key = calendar.invoiceKeyFor(
          this.dateProvider.format(date, 'YYYY-MM-DD', timezone),
        );
        if (!keys.has(key)) continue;
        add(due, key, rule.amount);
        if (rule.categoryId)
          (bills[key] ??= []).push({
            day: Number(this.dateProvider.format(date, 'D', timezone)),
            categoryId: rule.categoryId,
            amount: rule.amount,
            pending: true,
          });
      }
    }
  }
}
