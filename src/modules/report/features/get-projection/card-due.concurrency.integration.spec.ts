import {
  AccountType,
  RecurrenceFrequency,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import * as schema from '@infra/databases/drizzle/schema';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import {
  createApplication,
  startPostgres,
  type ApplicationHandle,
  type PostgresHandle,
} from '@shared/cache/test-helpers/freshness-harness';
import { InMemoryCacheProvider } from '@shared/cache/test-helpers/in-memory-cache';
import { randomUUID } from 'node:crypto';
import { GetProjectionService } from './get-projection.handler';

jest.setTimeout(180000);
describe('card invoice cash projection', () => {
  let db: PostgresHandle;
  let app: ApplicationHandle;
  beforeAll(async () => {
    db = await startPostgres();
    app = await createApplication(db.db, new InMemoryCacheProvider());
  });
  afterAll(async () => {
    await app?.close();
    await db?.stop();
  });
  afterEach(() => jest.restoreAllMocks());

  async function seed(dueDay: number) {
    const workspaceId = randomUUID();
    const accountId = randomUUID();
    const cardId = randomUUID();
    const categoryId = randomUUID();
    await db.db.insert(schema.workspaces).values({
      id: workspaceId,
      name: 'WS',
      timezone: 'America/Sao_Paulo',
      cycle: 'monthly',
    });
    await db.db.insert(schema.accounts).values([
      {
        id: accountId,
        workspaceId,
        name: 'Cash',
        type: AccountType.CHECKING,
        balance: 100000,
        timezone: 'America/Sao_Paulo',
      },
      {
        id: cardId,
        workspaceId,
        name: 'Card',
        type: AccountType.CREDIT_CARD,
        dueDay,
        closingDaysBeforeDue: 5,
        timezone: 'America/Sao_Paulo',
      },
    ]);
    await db.db.insert(schema.categories).values({
      id: categoryId,
      workspaceId,
      name: 'Shopping',
      type: TransactionType.EXPENSE,
    });
    jest
      .spyOn(app.get(DateProvider), 'now')
      .mockReturnValue(new Date('2026-11-15T15:00:00Z'));
    return { workspaceId, accountId, cardId, categoryId };
  }

  async function expense(
    data: Awaited<ReturnType<typeof seed>>,
    amount: number,
    date: string,
  ) {
    await db.db.insert(schema.transactions).values({
      workspaceId: data.workspaceId,
      accountId: data.cardId,
      categoryId: data.categoryId,
      title: 'Card expense',
      amount,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.COMPLETED,
      date: new Date(date),
    });
  }

  async function projection(workspaceId: string, months = 2) {
    const result = await app
      .get(GetProjectionService)
      .execute({ workspaceId, sub: 'synthetic', months });
    if (result.isLeft()) throw result.value;
    return result.value.projection.months;
  }

  it('deducts the unpaid card invoice due before the end of the month', async () => {
    const data = await seed(25);
    await expense(data, 10000, '2026-11-10T15:00:00Z');
    const [november] = await projection(data.workspaceId);

    expect(november.endBalanceCents).toBe(90000);
    expect(november.sources.cardInvoicesDueCents).toBe(10000);
  });

  it('places a posted charge in the later invoice without deducting it twice', async () => {
    const data = await seed(6);
    await expense(data, 10000, '2026-11-10T15:00:00Z');
    const [november, december, january] = await projection(data.workspaceId, 3);

    expect(november.endBalanceCents).toBe(100000);
    expect(december.endBalanceCents).toBe(90000);
    expect(november.outflowCents).toBe(0);
    expect(december.outflowCents).toBe(10000);
    expect(december.netCents).toBe(-10000);
    expect(january.endBalanceCents).toBe(90000);
    expect(december.sources.cardInvoicesDueCents).toBe(10000);
    expect(january.sources.cardInvoicesDueCents).toBe(0);
  });

  it('subtracts only the unpaid portion after a partial card payment', async () => {
    const data = await seed(25);
    await expense(data, 10000, '2026-11-10T15:00:00Z');
    await db.db.insert(schema.transactions).values({
      workspaceId: data.workspaceId,
      accountId: data.accountId,
      destinationAccountId: data.cardId,
      categoryId: data.categoryId,
      title: 'Payment',
      amount: 4000,
      type: TransactionType.TRANSFER,
      status: TransactionStatus.COMPLETED,
      date: new Date('2026-11-12T15:00:00Z'),
    });
    const [november] = await projection(data.workspaceId);

    expect(november.endBalanceCents).toBe(94000);
    expect(november.sources.cardInvoicesDueCents).toBe(6000);
    expect(november.outflowCents).toBe(10000);
    expect(november.netCents).toBe(-10000);
  });

  it('places a pending card installment in the invoice due month', async () => {
    const data = await seed(6);
    await db.db.insert(schema.transactions).values({
      workspaceId: data.workspaceId,
      accountId: data.cardId,
      categoryId: data.categoryId,
      title: 'Future card expense',
      amount: 10000,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.PENDING,
      date: new Date('2026-11-20T15:00:00Z'),
    });
    const [november, december] = await projection(data.workspaceId);

    expect(november.endBalanceCents).toBe(100000);
    expect(december.endBalanceCents).toBe(90000);
  });

  it('does not count next month card recurrence in the current invoice', async () => {
    const data = await seed(6);
    const ruleId = randomUUID();
    await db.db.insert(schema.recurringTransactions).values({
      id: ruleId,
      workspaceId: data.workspaceId,
      accountId: data.cardId,
      categoryId: data.categoryId,
      title: 'Subscription',
      type: TransactionType.EXPENSE,
      amount: 10000,
      frequency: RecurrenceFrequency.MONTHLY,
      interval: 1,
      startDate: new Date('2026-11-10T15:00:00Z'),
      lastGenerated: new Date('2026-11-10T15:00:00Z'),
    });
    await db.db.insert(schema.transactions).values({
      workspaceId: data.workspaceId,
      accountId: data.cardId,
      categoryId: data.categoryId,
      recurringId: ruleId,
      title: 'Subscription',
      amount: 10000,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.COMPLETED,
      date: new Date('2026-11-10T15:00:00Z'),
    });
    jest
      .spyOn(app.get(DateProvider), 'now')
      .mockReturnValue(new Date('2026-12-01T15:00:00Z'));
    const [december] = await projection(data.workspaceId);

    expect(december.endBalanceCents).toBe(90000);
  });
  it('does not add a historical fixed bill twice when the next invoice already contains it', async () => {
    const data = await seed(6);
    const otherCategory = randomUUID();
    await db.db.insert(schema.categories).values({
      id: otherCategory,
      workspaceId: data.workspaceId,
      name: 'Other',
      type: TransactionType.EXPENSE,
    });
    const rows = ['08', '09', '10'].flatMap((month) =>
      [10, 11, 12, 13, 14].map((day) => ({
        workspaceId: data.workspaceId,
        accountId: data.accountId,
        categoryId: day === 10 ? data.categoryId : otherCategory,
        title: 'History',
        amount: day === 10 ? 10000 : 100,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.COMPLETED,
        date: new Date(`2026-${month}-${day}T15:00:00Z`),
      })),
    );
    await db.db.insert(schema.transactions).values(rows);
    await db.db.insert(schema.transactions).values({
      workspaceId: data.workspaceId,
      accountId: data.cardId,
      categoryId: data.categoryId,
      title: 'Scheduled bill',
      amount: 10000,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.PENDING,
      date: new Date('2026-11-20T15:00:00Z'),
    });
    const [, december] = await projection(data.workspaceId);
    expect(december.sources.cardInvoicesDueCents).toBe(10000);
    expect(december.sources.fixedBillsDueCents).toBe(0);
  });
  it('keeps an overdue invoice separate from the next expected monthly bill', async () => {
    const data = await seed(25);
    const otherCategory = randomUUID();
    await db.db
      .insert(schema.categories)
      .values({
        id: otherCategory,
        workspaceId: data.workspaceId,
        name: 'Other',
        type: TransactionType.EXPENSE,
      });
    const rows = ['07', '08', '09'].flatMap((month) =>
      [10, 11, 12, 13, 14].map((day) => ({
        workspaceId: data.workspaceId,
        accountId: data.accountId,
        categoryId: day === 10 ? data.categoryId : otherCategory,
        title: 'History',
        amount: day === 10 ? 10000 : 100,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.COMPLETED,
        date: new Date(`2026-${month}-${day}T15:00:00Z`),
      })),
    );
    await db.db.insert(schema.transactions).values(rows);
    await expense(data, 10000, '2026-10-10T15:00:00Z');
    const [november] = await projection(data.workspaceId);
    expect(november.sources.cardInvoicesDueCents).toBe(10000);
    expect(november.sources.fixedBillsDueCents).toBe(10000);
  });
});
