import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import {
  InvoiceCalendar,
  InvoiceKey,
  PlainDate,
} from '@modules/account/valueObjects/InvoiceCalendar';
import { InvoiceStatementTotals } from '@modules/account/valueObjects/InvoiceStatement';

export type CardInvoiceWindow = {
  accountId: string;
  timezone: string;
  periodStart: PlainDate;
  periodEnd: PlainDate;
  today: PlainDate;
  pendingStart?: PlainDate;
  includeDetails?: boolean;
};

export type CardInvoiceExpenseDetail = {
  categoryId: string;
  amount: bigint;
  date: PlainDate;
  recurring: boolean;
  installment: boolean;
};

export type CardInvoiceTotals = InvoiceStatementTotals & {
  pendingCharges: bigint;
  expenseDetails?: CardInvoiceExpenseDetail[];
};

export const cardInvoiceWindowOf = ({
  card,
  calendar,
  key,
  today,
  timezone,
}: {
  card: CreditCard;
  calendar: InvoiceCalendar;
  key: InvoiceKey;
  today: PlainDate;
  timezone: string;
}): CardInvoiceWindow => {
  const { periodStart, periodEnd } = calendar.bounds(key);

  return {
    accountId: card.id,
    timezone,
    periodStart,
    periodEnd,
    today,
  };
};
