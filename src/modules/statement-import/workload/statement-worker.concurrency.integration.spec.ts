import { UserRole } from '@constants/enums';
import { HttpException } from '@nestjs/common';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import Redis from 'ioredis';
import postgres from 'postgres';
import { GenericContainer } from 'testcontainers';
import {
  StatementWorker,
  STATEMENT_WORKER_RESOURCE_LIMITS,
  type StatementWorkerRequest,
} from './statement-worker';

jest.setTimeout(180_000);

describe('statement worker with PostgreSQL', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let worker: StatementWorker;
  let thread: Worker;
  let workerEnv: NodeJS.ProcessEnv;
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const accountId = randomUUID();
  const interruptedAccountId = randomUUID();
  const idleAccountId = randomUUID();
  const disconnectedAccountId = randomUUID();
  const cachedAccountId = randomUUID();
  const date = new Date(Date.now() - 3 * 86_400_000)
    .toISOString()
    .slice(0, 10)
    .replaceAll('-', '');
  const file = Buffer.from(
    `<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>${date}\n<TRNAMT>-10.00\n<FITID>id-1\n<MEMO>Compra Exemplo\n</STMTTRN></BANKTRANLIST></OFX>`,
  );
  const request: StatementWorkerRequest = {
    action: 'preview',
    user: { sub: userId, workspaceId, role: UserRole.USER },
    accountId,
    file,
  };

  beforeAll(async () => {
    execFileSync('npm', ['run', 'build'], {
      cwd: process.cwd(),
      stdio: 'ignore',
      timeout: 120_000,
    });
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
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${userId}, 'worker@example.test', 'hash', 'Test')`;
    await client`INSERT INTO workspaces (id, name, time_zone) VALUES (${workspaceId}, 'Test', 'America/Sao_Paulo')`;
    await client`INSERT INTO workspace_users (id, workspace_id, user_id, role) VALUES (${randomUUID()}, ${workspaceId}, ${userId}, 'USER')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${accountId}, ${workspaceId}, 'Conta', 'CHECKING', 10000)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${interruptedAccountId}, ${workspaceId}, 'Conta 2', 'CHECKING', 10000)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${idleAccountId}, ${workspaceId}, 'Conta 3', 'CHECKING', 10000)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${disconnectedAccountId}, ${workspaceId}, 'Conta 4', 'CHECKING', 10000)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${cachedAccountId}, ${workspaceId}, 'Conta 5', 'CHECKING', 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES (${workspaceId}, ${accountId}, 'OPENING', 10000, 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES (${workspaceId}, ${interruptedAccountId}, 'OPENING', 10000, 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES (${workspaceId}, ${idleAccountId}, 'OPENING', 10000, 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES (${workspaceId}, ${disconnectedAccountId}, 'OPENING', 10000, 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES (${workspaceId}, ${cachedAccountId}, 'OPENING', 10000, 10000)`;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    workerEnv = {
      ...process.env,
      DATABASE_URL: container.getConnectionUri(),
      JWT_PRIVATE_KEY: privateKey,
      JWT_PUBLIC_KEY: publicKey,
      REDIS_ENABLED: 'false',
    };
    worker = new StatementWorker(
      () =>
        (thread = new Worker(
          resolve(
            process.cwd(),
            'dist/src/modules/statement-import/workload/statement-worker-entry.js',
          ),
          {
            workerData: { nominaStatementWorker: true },
            resourceLimits: STATEMENT_WORKER_RESOURCE_LIMITS,
            env: workerEnv,
          },
        )),
    );
  });

  afterAll(async () => {
    await worker?.onModuleDestroy();
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('rejects a role revoked before the worker starts processing', async () => {
    await client`UPDATE workspace_users SET role = 'VIEWER' WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    try {
      let status = 200;
      try {
        await worker.execute(request);
      } catch (error) {
        status = error instanceof HttpException ? error.getStatus() : 0;
      }
      expect(status).toBe(401);
    } finally {
      await client`UPDATE workspace_users SET role = 'USER' WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    }
  });

  it('returns busy while another replica holds the global lock and recovers after release', async () => {
    let release = () => {};
    let ready = () => {};
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = client.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('nomina:statement-import'), hashtext('global'))`;
      ready();
      await released;
    });
    await waiting;
    try {
      await expect(worker.execute(request)).rejects.toMatchObject({
        status: 503,
        response: { code: 'STATEMENT_IMPORT_BUSY' },
      });
    } finally {
      release();
      await held;
    }
    const result = (await worker.execute(request)) as {
      data: { bank: string; rows: unknown[] };
    };
    expect(result.data.bank).toBe('inter');
    expect(result.data.rows).toHaveLength(1);
  });

  it('keeps the global lock while the database has a short idle transaction timeout', async () => {
    const url = new URL(container.getConnectionUri());
    url.searchParams.set(
      'options',
      '-c idle_in_transaction_session_timeout=50ms',
    );
    const guarded = new StatementWorker(
      () =>
        new Worker(
          resolve(
            process.cwd(),
            'dist/src/modules/statement-import/workload/statement-worker-entry.js',
          ),
          {
            workerData: { nominaStatementWorker: true },
            resourceLimits: STATEMENT_WORKER_RESOURCE_LIMITS,
            env: { ...workerEnv, DATABASE_URL: url.toString() },
          },
        ),
    );
    const input = { ...request, accountId: idleAccountId };
    const preview = (await guarded.execute(input)) as {
      data: { reviewToken: string };
    };
    const raw = JSON.stringify({
      reviewToken: preview.data.reviewToken,
      balanceMode: 'preserve_current',
      groups: [{ rows: [1] }],
      skippedRows: [],
    });
    let release = () => {};
    let ready = () => {};
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = client.begin(async (tx) => {
      await tx`SELECT id FROM accounts WHERE id = ${idleAccountId} FOR UPDATE`;
      ready();
      await released;
    });
    await waiting;
    const job = guarded.execute({ ...input, action: 'commit', raw });
    const settled = job.then(
      () => undefined,
      () => undefined,
    );
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        const [state] =
          await client`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%accounts%') AS blocked`;
        if (state.blocked) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const [state] =
        await client`SELECT pg_try_advisory_xact_lock(hashtext('nomina:statement-import'), hashtext('global')) AS acquired`;
      expect(state.acquired).toBe(false);
    } finally {
      release();
      await held;
      await settled;
      await guarded.onModuleDestroy();
    }
  });

  it('rolls back an interrupted commit and allows a fresh worker to retry', async () => {
    const input = { ...request, accountId: interruptedAccountId };
    const preview = (await worker.execute(input)) as {
      data: { reviewToken: string };
    };
    const raw = JSON.stringify({
      reviewToken: preview.data.reviewToken,
      balanceMode: 'preserve_current',
      groups: [{ rows: [1] }],
      skippedRows: [],
    });
    let release = () => {};
    let ready = () => {};
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = client.begin(async (tx) => {
      await tx`SELECT id FROM accounts WHERE id = ${interruptedAccountId} FOR UPDATE`;
      ready();
      await released;
    });
    await waiting;
    const job = worker.execute({ ...input, action: 'commit', raw });
    const failed = expect(job).rejects.toMatchObject({ status: 503 });
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        const [state] =
          await client`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%accounts%') AS blocked`;
        if (state.blocked) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
      await thread.terminate();
      await failed;
      await worker.whenIdle();
    } finally {
      release();
      await held;
    }
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions WHERE account_id = ${interruptedAccountId}) AS transactions, (SELECT balance FROM accounts WHERE id = ${interruptedAccountId}) AS balance`;
    expect(Number(state.transactions)).toBe(0);
    expect(Number(state.balance)).toBe(10000);
    const retry = (await worker.execute({
      ...input,
      action: 'commit',
      raw,
    })) as {
      data: { importedCount: number };
    };
    expect(retry.data.importedCount).toBe(1);
  });

  it('does not commit after the connection holding the global lock is lost', async () => {
    const input = { ...request, accountId: disconnectedAccountId };
    const preview = (await worker.execute(input)) as {
      data: { reviewToken: string };
    };
    const raw = JSON.stringify({
      reviewToken: preview.data.reviewToken,
      balanceMode: 'apply',
      groups: [{ rows: [1] }],
      skippedRows: [],
    });
    let release = () => {};
    let ready = () => {};
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = client.begin(async (tx) => {
      await tx`SELECT id FROM accounts WHERE id = ${disconnectedAccountId} FOR UPDATE`;
      ready();
      await released;
    });
    await waiting;
    const job = worker.execute({ ...input, action: 'commit', raw });
    const settled = job.then(
      () => undefined,
      () => undefined,
    );
    try {
      let guardPid = 0;
      let blocked = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        const [state] =
          await client`SELECT COALESCE((SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) LIMIT 1), 0)::int AS pid, EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%accounts%') AS blocked`;
        guardPid = Number(state.pid);
        blocked = Boolean(state.blocked);
        if (guardPid && blocked) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
      expect(guardPid).toBeGreaterThan(0);
      await client`SELECT pg_terminate_backend(${guardPid})`;
    } finally {
      release();
      await held;
      await settled;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions WHERE account_id = ${disconnectedAccountId}) AS transactions, (SELECT balance FROM accounts WHERE id = ${disconnectedAccountId}) AS balance`;
    expect(Number(state.transactions)).toBe(0);
    expect(Number(state.balance)).toBe(10000);
  });

  it('imports once and replays without changing the preserved balance', async () => {
    const preview = (await worker.execute(request)) as {
      data: { reviewToken: string };
    };
    const raw = JSON.stringify({
      reviewToken: preview.data.reviewToken,
      balanceMode: 'preserve_current',
      groups: [{ rows: [1] }],
      skippedRows: [],
    });
    const commit: StatementWorkerRequest = {
      ...request,
      action: 'commit',
      raw,
    };
    const first = (await worker.execute(commit)) as {
      data: { importedCount: number; replayed: boolean };
    };
    const replay = (await worker.execute(commit)) as {
      data: { importedCount: number; replayed: boolean };
    };
    expect(first.data).toMatchObject({ importedCount: 1, replayed: false });
    expect(replay.data).toMatchObject({ importedCount: 1, replayed: true });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions WHERE account_id = ${accountId}) AS transactions, (SELECT balance FROM accounts WHERE id = ${accountId}) AS balance`;
    expect(Number(state.transactions)).toBe(1);
    expect(Number(state.balance)).toBe(10000);
  });

  it('invalidates the cache only after the database commit', async () => {
    const cacheContainer = await new GenericContainer(
      'valkey/valkey:8.1-alpine',
    )
      .withExposedPorts(6379)
      .start();
    const cacheUrl = `redis://${cacheContainer.getHost()}:${cacheContainer.getMappedPort(6379)}`;
    const cache = new Redis(cacheUrl);
    const cachedWorker = new StatementWorker(
      () =>
        new Worker(
          resolve(
            process.cwd(),
            'dist/src/modules/statement-import/workload/statement-worker-entry.js',
          ),
          {
            workerData: { nominaStatementWorker: true },
            resourceLimits: STATEMENT_WORKER_RESOURCE_LIMITS,
            env: { ...workerEnv, REDIS_ENABLED: 'true', REDIS_URL: cacheUrl },
          },
        ),
    );
    try {
      await cache.set(`cache-gen:report:${workspaceId}`, '1');
      const input = { ...request, accountId: cachedAccountId };
      const preview = (await cachedWorker.execute(input)) as {
        data: { reviewToken: string };
      };
      const raw = JSON.stringify({
        reviewToken: preview.data.reviewToken,
        balanceMode: 'preserve_current',
        groups: [{ rows: [1] }],
        skippedRows: [],
      });
      const result = (await cachedWorker.execute({
        ...input,
        action: 'commit',
        raw,
      })) as { data: { cacheStatus: string } };
      expect(result.data.cacheStatus).toBe('clean');
      expect(await cache.get(`cache-gen:report:${workspaceId}`)).toBe('2');
      const [state] =
        await client`SELECT count(*)::int AS pending FROM statement_cache_invalidations WHERE workspace_id = ${workspaceId}`;
      expect(Number(state.pending)).toBe(0);
    } finally {
      await cachedWorker.onModuleDestroy();
      cache.disconnect();
      await cacheContainer.stop();
    }
  });
  it('imports and replays an investment transfer through the real worker', async () => {
    const checkingId = randomUUID();
    const investmentId = randomUUID();
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${checkingId}, ${workspaceId}, 'Corrente', 'CHECKING', 10000), (${investmentId}, ${workspaceId}, 'Reserva', 'INVESTMENT', 5000)`;
    const investmentFile = Buffer.from(
      file
        .toString()
        .replace('Compra Exemplo', 'Aplicação: reserva')
        .replace('id-1', 'investment-worker'),
    );
    const input = { ...request, accountId: checkingId, file: investmentFile };
    const preview = (await worker.execute(input)) as {
      data: { reviewToken: string };
    };
    const raw = JSON.stringify({
      reviewToken: preview.data.reviewToken,
      balanceMode: 'apply',
      groups: [],
      transferGroups: [
        {
          rows: [1],
          investmentAccountId: investmentId,
          investmentBalanceMode: 'apply',
          expectedInvestmentBalanceCents: 5000,
        },
      ],
      skippedRows: [],
    });
    const first = (await worker.execute({
      ...input,
      action: 'commit',
      raw,
    })) as { data: { replayed: boolean } };
    const replay = (await worker.execute({
      ...input,
      action: 'commit',
      raw,
    })) as { data: { replayed: boolean } };
    expect(first.data.replayed).toBe(false);
    expect(replay.data.replayed).toBe(true);
    const [state] =
      await client`SELECT (SELECT balance::int FROM accounts WHERE id = ${checkingId}) AS checking, (SELECT balance::int FROM accounts WHERE id = ${investmentId}) AS investment, (SELECT count(*)::int FROM transactions WHERE account_id = ${checkingId} AND destination_account_id = ${investmentId} AND type = 'TRANSFER') AS transfers`;
    expect(state).toEqual({ checking: 9000, investment: 6000, transfers: 1 });
  });
});
