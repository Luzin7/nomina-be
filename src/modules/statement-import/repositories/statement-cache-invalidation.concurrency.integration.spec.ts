import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { DrizzleStatementCacheInvalidationRepository } from '@infra/databases/drizzle/repositories/statement-cache-invalidation.repository';
import * as schema from '@infra/databases/drizzle/schema';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

jest.setTimeout(180_000);

describe('statement cache invalidation outbox', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let repository: DrizzleStatementCacheInvalidationRepository;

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
    repository = new DrizzleStatementCacheInvalidationRepository(
      new DrizzleService(db),
    );
    await client`INSERT INTO workspaces (id, name) VALUES ('ws-cache-a', 'A'), ('ws-cache-b', 'B')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('account-cache-a', 'ws-cache-a', 'A', 'CHECKING'), ('account-cache-b', 'ws-cache-b', 'B', 'CHECKING')`;
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-cache-a', 'account-cache-a', 'hash-a', 'inter', 'committed', now()), ('batch-cache-b', 'account-cache-b', 'hash-b', 'inter', 'committed', now()), ('batch-preview', 'account-cache-a', 'hash-preview', 'inter', 'preview', now())`;
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('lists only committed pending imports in the workspace', async () => {
    expect(await repository.findPending('ws-cache-a', 100)).toEqual([
      'batch-cache-a',
    ]);
    expect(await repository.findPending('ws-cache-b', 100)).toEqual([
      'batch-cache-b',
    ]);
  });

  it('finds workspaces with pending committed imports without including previews', async () => {
    expect(await repository.findPendingWorkspaces(100)).toEqual(
      expect.arrayContaining(['ws-cache-a', 'ws-cache-b']),
    );
    expect(await repository.findPendingWorkspaces(100)).toHaveLength(2);
  });

  it('does not hide other workspaces behind one large backlog', async () => {
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at, created_at) SELECT 'backlog-' || n, 'account-cache-a', 'backlog-hash-' || n, 'inter', 'committed', now(), now() - interval '1 hour' FROM generate_series(1, 101) AS n`;
    try {
      expect(await repository.findPendingWorkspaces(2)).toEqual([
        'ws-cache-a',
        'ws-cache-b',
      ]);
    } finally {
      await client`DELETE FROM statement_import_batches WHERE id LIKE 'backlog-%'`;
    }
  });

  it('acknowledges only explicitly named batches in the same workspace', async () => {
    await repository.acknowledge('ws-cache-a', [
      'batch-cache-a',
      'batch-cache-b',
      'batch-preview',
    ]);
    expect(await repository.findPending('ws-cache-a', 100)).toEqual([]);
    expect(await repository.findPending('ws-cache-b', 100)).toEqual([
      'batch-cache-b',
    ]);
    const [preview] =
      await client`SELECT cache_invalidated_at IS NULL AS pending FROM statement_import_batches WHERE id = 'batch-preview'`;
    expect(preview.pending).toBe(true);
  });

  it('retains a committed batch after cache failure and acknowledges it on retry', async () => {
    const counter = jest.fn().mockResolvedValueOnce(null).mockResolvedValue(1);
    const cache = {
      isEnabled: true,
      incrementCounter: counter,
    } as unknown as CacheProvider;
    const invalidation = new StatementCacheInvalidationService(
      repository,
      cache,
    );
    expect(await invalidation.execute('ws-cache-b')).toEqual({
      status: 'pending',
    });
    expect(await repository.findPending('ws-cache-b', 100)).toEqual([
      'batch-cache-b',
    ]);
    expect(await invalidation.execute('ws-cache-b')).toEqual({
      status: 'clean',
    });
    expect(await repository.findPending('ws-cache-b', 100)).toEqual([]);
  });
});
