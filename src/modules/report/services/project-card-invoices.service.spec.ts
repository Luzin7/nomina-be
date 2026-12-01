import { InvestmentAccount } from '@modules/account/entities/InvestmentAccount';
import { CardInvoiceRepository } from '@modules/account/repositories/contracts/CardInvoiceRepository';
import { makeCreditCard } from '@modules/account/test-helpers/mock-factories';
import { ProjectCardInvoicesService } from './project-card-invoices.service';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';

const totals = (
  chargesInPeriod: bigint,
  chargesBeforePeriod = 0n,
  paymentsBeforePeriod = 0n,
) => ({
  chargesBeforePeriod,
  paymentsBeforePeriod,
  chargesInPeriod,
  paymentsInPeriod: 0n,
  paymentsAfterClosing: 0n,
  pendingCharges: 0n,
});

describe('ProjectCardInvoicesService', () => {
  const invoices = {
    findTotals: jest.fn(),
  } as unknown as jest.Mocked<CardInvoiceRepository>;
  const service = new ProjectCardInvoicesService(
    invoices,
    new DayJsDateProvider(),
  );
  const input = {
    workspaceId: 'ws-1',
    timezone: 'America/Sao_Paulo',
    today: '2026-11-15',
    months: [{ key: '2026-11' }, { key: '2026-12' }, { key: '2027-01' }],
    recurringRules: [],
  };

  beforeEach(() => jest.resetAllMocks());

  it('allocates posted debt once, by invoice due month, net of payments', async () => {
    invoices.findTotals.mockResolvedValue([
      totals(10000n, 0n, 2000n),
      totals(5000n, 10000n, 2000n),
      totals(0n, 15000n, 2000n),
    ]);
    const result = await service.execute({
      ...input,
      accounts: [makeCreditCard({ id: 'card', dueDay: 25 })],
    });

    expect(result.posted).toEqual({
      '2026-11': 8000,
      '2026-12': 5000,
      '2027-01': 0,
    });
    expect(invoices.findTotals).toHaveBeenCalledTimes(1);
  });

  it('does not reserve invoices paid automatically from an investment account', async () => {
    const investment = InvestmentAccount.create(
      {
        workspaceId: 'ws-1',
        name: 'Reserve',
        timezone: input.timezone,
        balance: 100000n,
      },
      'reserve',
    );
    if (investment.isLeft()) throw investment.value;
    const card = makeCreditCard({
      id: 'card',
      autoPayEnabled: true,
      autoPaySourceAccountId: 'reserve',
    });

    expect(
      await service.execute({ ...input, accounts: [card, investment.value] }),
    ).toEqual({ due: {}, posted: {}, pending: {}, recurring: {}, bills: {} });
    expect(invoices.findTotals).not.toHaveBeenCalled();
  });

  it('keeps cumulative amounts separate for each card', async () => {
    invoices.findTotals.mockResolvedValue([
      totals(10000n),
      totals(0n, 10000n),
      totals(0n, 10000n),
      totals(4000n),
      totals(5000n, 4000n),
      totals(0n, 9000n),
    ]);

    const result = await service.execute({
      ...input,
      accounts: [makeCreditCard({ id: 'a' }), makeCreditCard({ id: 'b' })],
    });

    expect(result.posted).toEqual({
      '2026-11': 14000,
      '2026-12': 5000,
      '2027-01': 0,
    });
    expect(invoices.findTotals).toHaveBeenCalledTimes(1);
  });

  it('uses advance card payments to reduce pending invoice charges', async () => {
    invoices.findTotals.mockResolvedValue([
      { ...totals(0n, 0n, 4000n), pendingCharges: 10000n },
      totals(0n, 0n, 4000n),
      totals(0n, 0n, 4000n),
    ]);
    const result = await service.execute({
      ...input,
      accounts: [makeCreditCard({ id: 'card' })],
    });

    expect(result.due).toEqual({ '2026-11': 6000, '2026-12': 0, '2027-01': 0 });
  });
  it('does not treat a paid previous invoice as a current fixed bill', async () => {
    invoices.findTotals.mockResolvedValue([
      {
        ...totals(0n, 10000n, 10000n),
        expenseDetails: [
          {
            date: '2026-10-10',
            categoryId: 'bill',
            amount: 10000n,
            recurring: false,
            installment: false,
          },
        ],
      },
      totals(0n, 10000n, 10000n),
      totals(0n, 10000n, 10000n),
    ]);
    const result = await service.execute({
      ...input,
      accounts: [makeCreditCard({ id: 'card', dueDay: 25 })],
    });

    expect(result.bills['2026-11'] ?? []).toEqual([]);
  });
});
