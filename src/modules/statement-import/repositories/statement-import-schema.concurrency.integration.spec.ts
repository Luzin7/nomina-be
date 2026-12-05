import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import postgres from 'postgres';

jest.setTimeout(180_000);

describe('statement import database constraints', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withStartupTimeout(120_000)
      .start();
    client = postgres(container.getConnectionUri(), {
      max: 5,
      onnotice: () => undefined,
    });
    await migrate(drizzle(client), {
      migrationsFolder: resolve(process.cwd(), 'drizzle'),
    });
    await client`INSERT INTO workspaces (id, name) VALUES ('ws-import', 'test')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('acct-import', 'ws-import', 'test', 'CHECKING'), ('acct-other', 'ws-import', 'other', 'CHECKING')`;
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('enforces unique active files and allows reimport after rollback', async () => {
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-1', 'acct-import', 'hash-1', 'inter', 'committed', now())`;
    await expect(
      client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-duplicate', 'acct-import', 'hash-1', 'inter', 'preview', now())`,
    ).rejects.toMatchObject({ code: '23505' });
    await client`UPDATE statement_import_batches SET status = 'rolled_back' WHERE id = 'batch-1'`;
    await expect(
      client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-retry', 'acct-import', 'hash-1', 'inter', 'preview', now())`,
    ).resolves.toBeDefined();
  });

  it('forbids rows from naming an account different from their batch', async () => {
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-wrong-account', 'acct-import', 'hash-wrong-account', 'inter', 'preview', now())`;
    await expect(
      client`INSERT INTO statement_import_rows (id, batch_id, account_id, row_number, date, amount_cents, description, status) VALUES ('row-wrong', 'batch-wrong-account', 'acct-other', 1, '2026-11-30', -100, 'Example', 'pending')`,
    ).rejects.toMatchObject({ code: '23503' });
  });
  it('prevents the same verified bank identity from being committed concurrently', async () => {
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-race-a', 'acct-import', 'hash-race-a', 'inter', 'preview', now()), ('batch-race-b', 'acct-import', 'hash-race-b', 'inter', 'preview', now())`;
    const writes = await Promise.allSettled([
      client`INSERT INTO statement_import_rows (id, batch_id, account_id, row_number, date, amount_cents, description, source_key, status) VALUES ('race-row-a', 'batch-race-a', 'acct-import', 1, '2026-11-30', -100, 'Example', 'verified-source', 'committed')`,
      client`INSERT INTO statement_import_rows (id, batch_id, account_id, row_number, date, amount_cents, description, source_key, status) VALUES ('race-row-b', 'batch-race-b', 'acct-import', 1, '2026-11-30', -100, 'Example', 'verified-source', 'committed')`,
    ]);
    expect(
      writes.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const failed = writes.find((result) => result.status === 'rejected');
    expect(failed).toMatchObject({
      status: 'rejected',
      reason: { code: '23505' },
    });
    const [count] =
      await client`SELECT count(*)::int AS total FROM statement_import_rows WHERE account_id = 'acct-import' AND source_key = 'verified-source' AND status = 'committed'`;
    expect(count.total).toBe(1);
  });

  it('keeps cache invalidation pending until explicitly acknowledged', async () => {
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('batch-cache', 'acct-import', 'hash-cache', 'inter', 'committed', now())`;
    const [pending] =
      await client`SELECT cache_invalidated_at FROM statement_import_batches WHERE id = 'batch-cache'`;
    expect(pending.cache_invalidated_at).toBeNull();
    await client`UPDATE statement_import_batches SET cache_invalidated_at = now() WHERE id = 'batch-cache'`;
    const [acknowledged] =
      await client`SELECT cache_invalidated_at IS NOT NULL AS done FROM statement_import_batches WHERE id = 'batch-cache'`;
    expect(acknowledged.done).toBe(true);
  });
});
