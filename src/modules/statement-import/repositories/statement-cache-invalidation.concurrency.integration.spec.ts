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
});
