import { AccountType, isValidDueDay } from '@constants/enums';
import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import type { AnyAccount } from '@modules/account/entities/types';
import { CardInvoiceRepository } from '@modules/account/repositories/contracts/CardInvoiceRepository';
import {
  cardInvoiceWindowOf,
  type CardInvoiceTotals,
  type CardInvoiceWindow,
} from '@modules/account/valueObjects/CardInvoiceWindow';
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

const addBill = (
  bills: Record<string, PlainExpense[]>,
  key: string,
  bill: PlainExpense,
): void => {
  const current = bills[key] ?? [];
  current.push(bill);
  bills[key] = current;
};

type CardAllocation = {
  card: CreditCard;
  input: Pick<Input, 'months' | 'timezone' | 'recurringRules'>;
  windows: CardInvoiceWindow[];
  totals: CardInvoiceTotals[];
  result: ProjectedCardInvoices;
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
    cards.forEach((card, cardIndex) => {
      const start = cardIndex * months.length;
      this.allocateCard({
        card,
        input: { months, timezone, recurringRules },
        windows: windows.slice(start, start + months.length),
        totals: totals.slice(start, start + months.length),
        result: due,
      });
    });
    return due;
  }

  private allocateCard({
    card,
    input,
    windows,
    totals,
    result,
  }: CardAllocation): void {
    let previous = 0n;
    let previousCombined = 0n;
    let cumulativePending = 0n;
    let cumulativeRecurring = 0n;
    const cardRecurring: Record<string, number> = {};
    this.addRecurring({
      card,
      ...input,
      due: cardRecurring,
      bills: result.bills,
    });
    input.months.forEach(({ key }, index) => {
      const invoice = totals[index];
      const statement = buildInvoiceStatementFromTotals(invoice);
      const increment =
        statement.remaining > previous ? statement.remaining - previous : 0n;
      add(result.posted, key, Number(increment));
      add(result.pending, key, Number(invoice.pendingCharges));
      this.addInvoiceBills({
        invoice,
        window: windows[index],
        key,
        bills: result.bills,
      });
      const recurring = cardRecurring[key] ?? 0;
      add(result.recurring, key, recurring);
      cumulativePending += invoice.pendingCharges;
      cumulativeRecurring += BigInt(recurring);
      const combined =
        statement.total -
        invoice.paymentsAfterClosing +
        cumulativePending +
        cumulativeRecurring;
      const combinedDue = combined > 0n ? combined : 0n;
      add(
        result.due,
        key,
        Number(
          combinedDue > previousCombined ? combinedDue - previousCombined : 0n,
        ),
      );
      if (combinedDue > previousCombined) previousCombined = combinedDue;
      if (statement.remaining > previous) previous = statement.remaining;
    });
  }

  private addInvoiceBills({
    invoice,
    window,
    key,
    bills,
  }: {
    invoice: CardInvoiceTotals;
    window: CardInvoiceWindow;
    key: string;
    bills: Record<string, PlainExpense[]>;
  }): void {
    for (const detail of invoice.expenseDetails ?? []) {
      if (detail.date < window.periodStart) continue;
      if (
        detail.date.slice(0, 7) === key &&
        !detail.recurring &&
        !detail.installment
      )
        continue;
      addBill(bills, key, {
        day: Number(detail.date.slice(8, 10)),
        categoryId: detail.categoryId,
        amount: Number(detail.amount),
        pending: true,
      });
    }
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
      calendar.bounds(months.at(-1)!.key).periodEnd,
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
          addBill(bills, key, {
            day: Number(this.dateProvider.format(date, 'D', timezone)),
            categoryId: rule.categoryId,
            amount: rule.amount,
            pending: true,
          });
      }
    }
  }
}
