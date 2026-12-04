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
import { StatementCacheReadGuard } from '@infra/cache/statement-cache-read-guard';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

jest.setTimeout(180_000);

describe('statement cache invalidation outbox', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let repository: DrizzleStatementCacheInvalidationRepository;
  let guard: StatementCacheReadGuard;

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
    guard = new StatementCacheReadGuard(new DrizzleService(db));
    await client`INSERT INTO workspaces (id, name) VALUES ('ws-cache-a', 'A'), ('ws-cache-b', 'B')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('account-cache-a', 'ws-cache-a', 'A', 'CHECKING'), ('account-cache-b', 'ws-cache-b', 'B', 'CHECKING')`;
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-cache-a', 'account-cache-a', 'hash-a', 'inter', 'committed', now()), ('batch-cache-b', 'account-cache-b', 'hash-b', 'inter', 'committed', now()), ('batch-preview', 'account-cache-a', 'hash-preview', 'inter', 'preview', now())`;
    await client`INSERT INTO statement_cache_invalidations (id, workspace_id) VALUES ('batch-cache-a', 'ws-cache-a'), ('batch-cache-b', 'ws-cache-b')`;
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('bypasses cached reads only while the workspace has an unacknowledged committed import', async () => {
    expect(await guard.canReadCached('ws-cache-a')).toBe(false);
    expect(await guard.canReadCached('ws-other')).toBe(true);
    await client`DELETE FROM statement_cache_invalidations WHERE id = 'batch-cache-a'`;
    expect(await guard.canReadCached('ws-cache-a')).toBe(true);
    await client`INSERT INTO statement_cache_invalidations (id, workspace_id) VALUES ('batch-cache-a', 'ws-cache-a')`;
  });

  it('retains the pending invalidation when an account is deleted', async () => {
    await client`INSERT INTO workspaces (id, name) VALUES ('ws-cache-deleted', 'Deleted')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('account-cache-deleted', 'ws-cache-deleted', 'Deleted', 'CHECKING')`;
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-cache-deleted', 'account-cache-deleted', 'hash-deleted', 'inter', 'committed', now())`;
    await client`INSERT INTO statement_cache_invalidations (id, workspace_id) VALUES ('batch-cache-deleted', 'ws-cache-deleted')`;
    await client`DELETE FROM accounts WHERE id = 'account-cache-deleted'`;
    expect(await guard.canReadCached('ws-cache-deleted')).toBe(false);
    expect(await repository.findPending('ws-cache-deleted', 100)).toEqual([
      'batch-cache-deleted',
    ]);
    const cache = {
      isEnabled: true,
      incrementCounter: jest.fn().mockResolvedValue(1),
    } as unknown as CacheProvider;
    const invalidation = new StatementCacheInvalidationService(
      repository,
      cache,
    );
    expect(await invalidation.execute('ws-cache-deleted')).toEqual({
      status: 'clean',
    });
    expect(cache.incrementCounter).toHaveBeenCalledTimes(3);
    expect(await guard.canReadCached('ws-cache-deleted')).toBe(true);
  });

  it('bypasses cached reads when the pending-import query fails', async () => {
    const empty = await new PostgreSqlContainer('postgres:16-alpine').start();
    const emptyClient = postgres(empty.getConnectionUri(), {
      max: 1,
      onnotice: () => undefined,
    });
    try {
      const emptyDb = drizzle(emptyClient, { schema });
      const unavailableGuard = new StatementCacheReadGuard(
        new DrizzleService(emptyDb),
      );
      expect(await unavailableGuard.canReadCached('ws-cache-a')).toBe(false);
    } finally {
      await emptyClient.end({ timeout: 5 });
      await empty.stop();
    }
  });

  it('does not wait indefinitely for a saturated database pool', async () => {
    const monitor = postgres(container.getConnectionUri(), {
      max: 1,
      onnotice: () => undefined,
    });
    const held = Array.from({ length: 5 }, () =>
      client.begin(async (tx) => {
        await tx`SELECT pg_sleep(3)`;
      }),
    );
    try {
      const deadline = Date.now() + 5000;
      while (true) {
        const [row] =
          await monitor`SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' AND query ILIKE '%pg_sleep(3)%'`;
        if (row.active >= 5) break;
        if (Date.now() > deadline)
          throw new Error('test pool did not saturate');
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      const started = Date.now();
      expect(await guard.canReadCached('ws-cache-a')).toBe(false);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await Promise.all(held);
      await monitor.end({ timeout: 5 });
    }
  });

  it('bypasses cached reads when the pending-import check cannot be executed', async () => {
    const emptyContainer = await new PostgreSqlContainer(
      'postgres:16-alpine',
    ).start();
    const emptyClient = postgres(emptyContainer.getConnectionUri(), {
      max: 1,
      onnotice: () => undefined,
    });
    try {
      const emptyDatabase = drizzle(emptyClient, { schema });
      const unavailableGuard = new StatementCacheReadGuard(
        new DrizzleService(emptyDatabase),
      );
      expect(await unavailableGuard.canReadCached('ws-cache-a')).toBe(false);
    } finally {
      await emptyClient.end({ timeout: 5 });
      await emptyContainer.stop();
    }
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
    await client`INSERT INTO statement_cache_invalidations (id, workspace_id, created_at) SELECT 'backlog-' || n, 'ws-cache-a', now() - interval '1 hour' FROM generate_series(1, 101) AS n`;
    try {
      expect(await repository.findPendingWorkspaces(2)).toEqual([
        'ws-cache-a',
        'ws-cache-b',
      ]);
    } finally {
      await client`DELETE FROM statement_import_batches WHERE id LIKE 'backlog-%'`;
      await client`DELETE FROM statement_cache_invalidations WHERE id LIKE 'backlog-%'`;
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
