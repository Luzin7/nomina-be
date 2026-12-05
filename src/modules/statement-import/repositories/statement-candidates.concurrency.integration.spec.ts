import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { makeCheckingAccount } from '@modules/account/test-helpers/mock-factories';
import { PreviewStatementService } from '@modules/statement-import/features/preview-statement/preview-statement.service';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { DrizzleStatementMerchantRepository } from '@infra/databases/drizzle/repositories/statement-merchant.repository';
import { DrizzleStatementRevisionRepository } from '@infra/databases/drizzle/repositories/statement-revision.repository';
import { TransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/transaction.repository';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { TransactionStatus } from '@constants/enums';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';

jest.setTimeout(180_000);

describe('statement matching candidates', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let repository: DrizzleStatementCandidateRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withStartupTimeout(120_000)
      .start();
    client = postgres(container.getConnectionUri(), {
      max: 5,
      onnotice: () => undefined,
    });
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
    repository = new DrizzleStatementCandidateRepository(
      new DrizzleService(db),
      new DayJsDateProvider(),
    );
    await client`INSERT INTO workspaces (id, name) VALUES ('ws-candidates', 'test'), ('ws-other', 'other')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('account-a', 'ws-candidates', 'A', 'CHECKING'), ('account-b', 'ws-candidates', 'B', 'CHECKING'), ('account-card', 'ws-candidates', 'Card', 'CREDIT_CARD'), ('account-other', 'ws-other', 'C', 'CHECKING')`;
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES ('category-a', 'ws-candidates', 'Test', 'EXPENSE'), ('category-other', 'ws-other', 'Test', 'EXPENSE')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, destination_account_id, category_id, title, amount, date, type, status) VALUES
      ('expense', 'ws-candidates', 'account-a', NULL, 'category-a', 'Expense', 500, '2026-12-01T02:30:00Z', 'EXPENSE', 'COMPLETED'),
      ('incoming', 'ws-candidates', 'account-b', 'account-a', 'category-a', 'Transfer', 750, '2026-11-30T12:00:00Z', 'TRANSFER', 'COMPLETED'),
      ('outgoing', 'ws-candidates', 'account-a', 'account-b', 'category-a', 'Transfer', 225, '2026-11-30T12:00:00Z', 'TRANSFER', 'COMPLETED'),
      ('income', 'ws-candidates', 'account-a', NULL, 'category-a', 'Income', 300, '2026-11-30T12:00:00Z', 'INCOME', 'PENDING'),
      ('next-day', 'ws-candidates', 'account-a', NULL, 'category-a', 'Next day', 500, '2026-12-01T03:00:00Z', 'EXPENSE', 'COMPLETED'),
      ('other-account', 'ws-candidates', 'account-b', NULL, 'category-a', 'Other account', 500, '2026-11-30T12:00:00Z', 'EXPENSE', 'COMPLETED'),
      ('other-workspace', 'ws-other', 'account-other', NULL, 'category-other', 'Other workspace', 500, '2026-11-30T12:00:00Z', 'EXPENSE', 'COMPLETED'),
      ('card-payment', 'ws-candidates', 'account-a', 'account-card', 'category-a', 'Card payment', 900, '2026-11-30T12:00:00Z', 'TRANSFER', 'COMPLETED')`;
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('returns only the account and workspace candidates using their local date and direction', async () => {
    const result = await repository.findCandidates({
      workspaceId: 'ws-candidates',
      accountId: 'account-a',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
    });
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'expense',
          date: '2026-11-30',
          amountCents: -500,
        }),
        expect.objectContaining({
          id: 'incoming',
          date: '2026-11-30',
          amountCents: 750,
        }),
        expect.objectContaining({
          id: 'outgoing',
          amountCents: -225,
          kind: 'own_transfer',
        }),
        expect.objectContaining({
          id: 'card-payment',
          amountCents: -900,
          kind: 'card_payment',
        }),
        expect.objectContaining({
          id: 'income',
          amountCents: 300,
          status: 'PENDING',
        }),
      ]),
    );
    expect(result).toHaveLength(5);
  });

  it('builds a read-only preview with real database candidates', async () => {
    const accounts = {
      findById: jest.fn().mockResolvedValue(
        makeCheckingAccount({
          id: 'account-a',
          workspaceId: 'ws-candidates',
          balance: 0n,
        }),
      ),
    } as unknown as AccountRepository;
    const timezone = {
      execute: jest.fn().mockResolvedValue('America/Sao_Paulo'),
    } as unknown as GetWorkspaceTimezoneService;
    const tokens = {
      issue: jest.fn().mockReturnValue('signed-preview'),
    } as unknown as StatementPreviewTokenService;
    const service = new PreviewStatementService(
      accounts,
      repository,
      timezone,
      tokens,
      new DrizzleStatementRevisionRepository(
        new DrizzleService(drizzle(client, { schema })),
      ),
      new DrizzleStatementMerchantRepository(
        new DrizzleService(drizzle(client, { schema })),
      ),
    );
    const file = Buffer.from(
      '<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-5.00\n<FITID>id-1\n<MEMO>Expense\n</STMTTRN></BANKTRANLIST></OFX>',
    );
    const result = await service.execute({
      actorId: 'user-candidates',
      workspaceId: 'ws-candidates',
      accountId: 'account-a',
      file,
    });
    expect(result.isRight()).toBe(true);
    if (result.isLeft()) throw result.value;
    expect(result.value.rows[0].match).toEqual({
      classification: 'ambiguous',
      candidateCount: 1,
      suspectedKinds: ['ordinary'],
      candidates: [
        {
          id: 'expense',
          title: 'Expense',
          status: 'COMPLETED',
          kind: 'ordinary',
          date: '2026-11-30',
        },
      ],
    });
    const [account] =
      await client`SELECT balance FROM accounts WHERE id = 'account-a'`;
    expect(Number(account.balance)).toBe(0);
  });

  it('does not return account rows for a different workspace', async () => {
    const result = await repository.findCandidates({
      workspaceId: 'ws-other',
      accountId: 'account-a',
      timezone: 'UTC',
      startDate: '2026-11-30',
      endDate: '2026-12-01',
    });
    expect(result).toEqual([]);
  });

  it('flags a legacy card-payment category even when the transaction type is expense', async () => {
    const id = SYSTEM_CATEGORY.CREDIT_CARD_PAYMENT.id;
    await client`INSERT INTO categories (id, name, type, is_system_category) VALUES (${id}, 'Card', 'EXPENSE', true) ON CONFLICT (id) DO NOTHING`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status) VALUES ('legacy-card', 'ws-candidates', 'account-a', ${id}, 'Card', 1300, '2026-11-30T12:00:00Z', 'EXPENSE', 'COMPLETED')`;
    const result = await repository.findCandidates({
      workspaceId: 'ws-candidates',
      accountId: 'account-a',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
    });
    expect(result).toContainEqual(
      expect.objectContaining({ id: 'legacy-card', kind: 'card_payment' }),
    );
  });

  it('reverses a historical expense on deletion when the opening balance already included it', async () => {
    const ledger = new TransactionRepositoryImplementation(
      new DrizzleService(drizzle(client, { schema })),
    );
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status)
      VALUES ('historical-expense', 'ws-candidates', 'account-b', 'category-a', 'Historical', 500, '2026-11-01T12:00:00Z', 'EXPENSE', 'COMPLETED')`;
    const deleted = await ledger.deleteWithBalanceEffect('historical-expense', {
      actorId: 'test-actor',
    });
    expect(deleted.isRight()).toBe(true);
    const [account] =
      await client`SELECT balance FROM accounts WHERE id = 'account-b'`;
    const [movements] =
      await client`SELECT COALESCE(sum(delta), 0) AS total FROM balance_movements WHERE account_id = 'account-b'`;
    expect(Number(account.balance)).toBe(500);
    expect(Number(movements.total)).toBe(500);
  });

  it('adjusts a preserved historical expense when its status changes', async () => {
    const ledger = new TransactionRepositoryImplementation(
      new DrizzleService(drizzle(client, { schema })),
    );
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('account-history', 'ws-candidates', 'History', 'CHECKING', 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES ('ws-candidates', 'account-history', 'OPENING', 10000, 10000)`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status)
      VALUES ('history-status', 'ws-candidates', 'account-history', 'category-a', 'Historical', 300, '2026-11-01T12:00:00Z', 'EXPENSE', 'COMPLETED')`;
    const pending = await ledger.updateStatusWithBalanceEffect(
      {
        transactionId: 'history-status',
        workspaceId: 'ws-candidates',
        status: TransactionStatus.PENDING,
      },
      { actorId: 'test-actor' },
    );
    expect(pending.isRight()).toBe(true);
    const [afterPending] =
      await client`SELECT balance FROM accounts WHERE id = 'account-history'`;
    expect(Number(afterPending.balance)).toBe(10300);
    const completed = await ledger.updateStatusWithBalanceEffect(
      {
        transactionId: 'history-status',
        workspaceId: 'ws-candidates',
        status: TransactionStatus.COMPLETED,
      },
      { actorId: 'test-actor' },
    );
    expect(completed.isRight()).toBe(true);
    const [final] =
      await client`SELECT balance FROM accounts WHERE id = 'account-history'`;
    const [movements] =
      await client`SELECT COALESCE(sum(delta), 0) AS total FROM balance_movements WHERE account_id = 'account-history'`;
    expect(Number(final.balance)).toBe(10000);
    expect(Number(movements.total)).toBe(10000);
  });
  it('fails rather than silently truncating a period with too many candidates', async () => {
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status)
      SELECT 'bulk-' || n, 'ws-candidates', 'account-a', 'category-a', 'Example', 100, '2026-11-20T12:00:00Z', 'EXPENSE', 'COMPLETED'
      FROM generate_series(1, 50001) AS n`;
    await expect(
      repository.findCandidates({
        workspaceId: 'ws-candidates',
        accountId: 'account-a',
        timezone: 'UTC',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
      }),
    ).rejects.toMatchObject({ name: 'StatementCandidateLimitError' });
  });
});
