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
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('account-a', 'ws-candidates', 'A', 'CHECKING'), ('account-b', 'ws-candidates', 'B', 'CHECKING'), ('account-other', 'ws-other', 'C', 'CHECKING')`;
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES ('category-a', 'ws-candidates', 'Test', 'EXPENSE'), ('category-other', 'ws-other', 'Test', 'EXPENSE')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, destination_account_id, category_id, title, amount, date, type, status) VALUES
      ('expense', 'ws-candidates', 'account-a', NULL, 'category-a', 'Expense', 500, '2026-12-01T02:30:00Z', 'EXPENSE', 'COMPLETED'),
      ('incoming', 'ws-candidates', 'account-b', 'account-a', 'category-a', 'Transfer', 750, '2026-11-30T12:00:00Z', 'TRANSFER', 'COMPLETED'),
      ('outgoing', 'ws-candidates', 'account-a', 'account-b', 'category-a', 'Transfer', 225, '2026-11-30T12:00:00Z', 'TRANSFER', 'COMPLETED'),
      ('income', 'ws-candidates', 'account-a', NULL, 'category-a', 'Income', 300, '2026-11-30T12:00:00Z', 'INCOME', 'PENDING'),
      ('next-day', 'ws-candidates', 'account-a', NULL, 'category-a', 'Next day', 500, '2026-12-01T03:00:00Z', 'EXPENSE', 'COMPLETED'),
      ('other-account', 'ws-candidates', 'account-b', NULL, 'category-a', 'Other account', 500, '2026-11-30T12:00:00Z', 'EXPENSE', 'COMPLETED'),
      ('other-workspace', 'ws-other', 'account-other', NULL, 'category-other', 'Other workspace', 500, '2026-11-30T12:00:00Z', 'EXPENSE', 'COMPLETED')`;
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
        expect.objectContaining({ id: 'outgoing', amountCents: -225 }),
        expect.objectContaining({
          id: 'income',
          amountCents: 300,
          status: 'PENDING',
        }),
      ]),
    );
    expect(result).toHaveLength(4);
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
