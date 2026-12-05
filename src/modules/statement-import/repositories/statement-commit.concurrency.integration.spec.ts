import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { DrizzleStatementCommitRepository } from '@infra/databases/drizzle/repositories/statement-commit.repository';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { DrizzleStatementMerchantRepository } from '@infra/databases/drizzle/repositories/statement-merchant.repository';
import * as schema from '@infra/databases/drizzle/schema';
import { statementPreviewFingerprint } from '@modules/statement-import/preview/statement-preview-fingerprint';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { UNCLASSIFIED_CATEGORIES } from '@modules/statement-import/commit/unclassified-categories';
import { RecurringTransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/recurring-transaction.repository';
import { RecurringTransactionMapper } from '@infra/databases/drizzle/mappers/recurring-transaction.mapper';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { TransactionStatus, TransactionType } from '@constants/enums';
import { TransactionRepositoryImplementation } from '@infra/databases/drizzle/repositories/transaction.repository';
import { DrizzleStatementCacheInvalidationRepository } from '@infra/databases/drizzle/repositories/statement-cache-invalidation.repository';
import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { CommitStatementService } from '@modules/statement-import/features/commit-statement/commit-statement.service';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { RedisService } from '@infra/cache/redis/RedisService';
import { StatementCacheReadGuard } from '@infra/cache/statement-cache-read-guard';
import { env } from '@infra/env';
import { ConfigService } from '@nestjs/config';
import { GenericContainer } from 'testcontainers';
import { readLedgerGeneration } from '@shared/cache/report-cache';
import { buildCacheKey } from '@shared/cache/cache-key';
import { readThrough } from '@shared/cache/read-through';
import { left, right } from '@shared/core/errors/Either';
import { BalanceEvolutionService } from '@modules/report/features/get-balance-evolution/get-balance-evolution.handler';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { MonthProjectionRepositoryImplementation } from '@infra/databases/drizzle/repositories/month-projection.repository';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import postgres from 'postgres';

jest.setTimeout(180_000);
jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

const file = Buffer.from(
  '<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>id-1\n<MEMO>Example\n</STMTTRN></BANKTRANLIST></OFX>',
);
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const tokens = new StatementPreviewTokenService(
  new JwtService({ privateKey, publicKey }),
);
const fingerprint = (statement = file) =>
  statementPreviewFingerprint({
    workspaceId: 'ws-commit',
    accountId: 'account-commit',
    balanceCents: 10_000n,
    timezone: 'America/Sao_Paulo',
    file: statement,
    candidates: [],
  });
const token = (statement = file) =>
  tokens.issue({
    actorId: 'user-commit',
    workspaceId: 'ws-commit',
    accountId: 'account-commit',
    fingerprint: fingerprint(statement),
  });
const request = () => ({
  workspaceId: 'ws-commit',
  accountId: 'account-commit',
  actorId: 'user-commit',
  file,
  reviewToken: token(),
  balanceMode: 'preserve_current' as const,
  decisions: [
    {
      nativeId: 'id-1',
      decision: 'import' as const,
      categoryId: 'category-commit',
    },
  ],
});

describe('atomic statement commit', () => {
  let container: StartedPostgreSqlContainer;
  let client: postgres.Sql;
  let repository: DrizzleStatementCommitRepository;
  let recurringRepository: RecurringTransactionRepositoryImplementation;
  let transactionRepository: TransactionRepositoryImplementation;
  let candidateRepository: DrizzleStatementCandidateRepository;
  let cacheRepository: DrizzleStatementCacheInvalidationRepository;
  let database: DrizzleService;
  let evolution: BalanceEvolutionService;
  let projection: MonthProjectionRepositoryImplementation;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine')
      .withStartupTimeout(120_000)
      .start();
    client = postgres(container.getConnectionUri(), {
      max: 5,
      onnotice: () => undefined,
    });
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
    const service = new DrizzleService(db);
    database = service;
    projection = new MonthProjectionRepositoryImplementation(service);
    const date = new DayJsDateProvider();
    jest.spyOn(date, 'now').mockReturnValue(new Date('2026-12-03T12:00:00Z'));
    evolution = new BalanceEvolutionService(
      service,
      {
        isEnabled: false,
        readCounter: async () => null,
      } as unknown as CacheProvider,
      {
        execute: async () => 'America/Sao_Paulo',
      } as unknown as GetWorkspaceTimezoneService,
      date,
    );
    candidateRepository = new DrizzleStatementCandidateRepository(
      service,
      date,
    );
    repository = new DrizzleStatementCommitRepository(
      service,
      date,
      candidateRepository,
      tokens,
      new DrizzleStatementMerchantRepository(service),
    );
    recurringRepository = new RecurringTransactionRepositoryImplementation(
      service,
    );
    transactionRepository = new TransactionRepositoryImplementation(service);
    cacheRepository = new DrizzleStatementCacheInvalidationRepository(service);
  });

  beforeEach(async () => {
    await client`TRUNCATE users, accounts, balance_movements, workspaces, categories CASCADE`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES ('user-commit', 'test@example.com', 'hash', 'Test')`;
    await client`INSERT INTO workspaces (id, name, time_zone) VALUES ('ws-commit', 'Test', 'America/Sao_Paulo')`;
    await client`INSERT INTO workspace_users (id, workspace_id, user_id, role) VALUES ('membership-commit', 'ws-commit', 'user-commit', 'USER')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('account-commit', 'ws-commit', 'Test', 'CHECKING', 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES ('ws-commit', 'account-commit', 'OPENING', 10000, 10000)`;
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES ('category-commit', 'ws-commit', 'Test', 'EXPENSE')`;
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('commits historical transactions once without changing the current balance under concurrent retries', async () => {
    const results = await Promise.all([
      repository.execute(request()),
      repository.execute(request()),
    ]);
    expect(results.map((result) => result.replayed).sort()).toEqual([
      false,
      true,
    ]);
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches WHERE status = 'committed') AS batches, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance, (SELECT sum(delta) FROM balance_movements WHERE account_id = 'account-commit') AS movements`;
    expect(Number(state.transactions)).toBe(1);
    expect(Number(state.batches)).toBe(1);
    expect(Number(state.balance)).toBe(10000);
    expect(Number(state.movements)).toBe(10000);
    const [outbox] =
      await client`SELECT count(*)::int AS total FROM statement_cache_invalidations WHERE workspace_id = 'ws-commit'`;
    expect(outbox.total).toBe(1);
  });

  it('sets the normal transaction timestamps and actor on import', async () => {
    await repository.execute(request());
    const [transaction] =
      await client`SELECT created_at, updated_at, created_by FROM transactions WHERE account_id = 'account-commit'`;
    expect(transaction.created_at).not.toBeNull();
    expect(transaction.updated_at).not.toBeNull();
    expect(transaction.created_by).toBe('user-commit');
  });

  it('stores a merchant key for new imported transactions', async () => {
    await repository.execute(request());
    const [transaction] =
      await client`SELECT merchant_key FROM transactions WHERE account_id = 'account-commit'`;
    expect(transaction.merchant_key).toBe('EXAMPLE');
  });

  it('records whether a category was selected or left unclassified', async () => {
    await repository.execute(request());
    const [row] =
      await client`SELECT category_source FROM statement_import_rows`;
    expect(row.category_source).toBe('user_selected');
  });

  it('records a history suggestion only when the signed preview and current history agree', async () => {
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, merchant_key, amount, date, type, status) VALUES ('history', 'ws-commit', 'account-commit', 'category-commit', 'Example', 'EXAMPLE', 1000, '2026-10-01', 'EXPENSE', 'COMPLETED')`;
    const reviewFingerprint = statementPreviewFingerprint({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      balanceCents: 10000n,
      timezone: 'America/Sao_Paulo',
      file,
      candidates: [],
      suggestions: [
        {
          merchantKey: 'EXAMPLE',
          type: TransactionType.EXPENSE,
          categoryId: 'category-commit',
        },
      ],
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: reviewFingerprint,
    });
    await repository.execute({
      ...request(),
      reviewToken,
      decisions: [
        { ...request().decisions[0], categorySource: 'merchant_history' },
      ],
    });
    const [row] =
      await client`SELECT category_source FROM statement_import_rows`;
    expect(row.category_source).toBe('merchant_history');
  });

  it('rejects a claimed history source absent from the reviewed suggestions', async () => {
    await expect(
      repository.execute({
        ...request(),
        decisions: [
          { ...request().decisions[0], categorySource: 'merchant_history' },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementRowDecisionError' });
    const [state] =
      await client`SELECT count(*)::int AS count FROM statement_import_rows`;
    expect(state.count).toBe(0);
  });

  it('rejects a history suggestion changed since preview', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES ('other-category', 'ws-commit', 'Other', 'EXPENSE')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, merchant_key, amount, date, type, status) VALUES ('history', 'ws-commit', 'account-commit', 'other-category', 'Example', 'EXAMPLE', 1000, '2026-10-01', 'EXPENSE', 'COMPLETED')`;
    const reviewFingerprint = statementPreviewFingerprint({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      balanceCents: 10000n,
      timezone: 'America/Sao_Paulo',
      file,
      candidates: [],
      suggestions: [
        {
          merchantKey: 'EXAMPLE',
          type: TransactionType.EXPENSE,
          categoryId: 'category-commit',
        },
      ],
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: reviewFingerprint,
    });
    await expect(
      repository.execute({
        ...request(),
        reviewToken,
        decisions: [
          { ...request().decisions[0], categorySource: 'merchant_history' },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementPreviewChangedError' });
  });

  it('suggests the latest eligible category only within the requested workspace and type', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES ('older', 'ws-commit', 'Older', 'EXPENSE'), ('newer', 'ws-commit', 'Newer', 'EXPENSE'), ('hidden', 'ws-commit', 'Hidden', 'EXPENSE')`;
    await client`UPDATE categories SET is_hidden = true WHERE id = 'hidden'`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, merchant_key, amount, date, type, status) VALUES ('old', 'ws-commit', 'account-commit', 'older', 'Store', 'STORE', 100, '2026-10-01', 'EXPENSE', 'COMPLETED'), ('new', 'ws-commit', 'account-commit', 'newer', 'Store', 'STORE', 100, '2026-11-01', 'EXPENSE', 'COMPLETED'), ('hidden-tx', 'ws-commit', 'account-commit', 'hidden', 'Store', 'STORE', 100, '2026-12-01', 'EXPENSE', 'COMPLETED')`;
    const merchant = new DrizzleStatementMerchantRepository(database);
    const result = await merchant.findLatest({
      workspaceId: 'ws-commit',
      keys: [
        { merchantKey: 'STORE', type: TransactionType.EXPENSE },
        { merchantKey: 'STORE', type: TransactionType.INCOME },
      ],
    });
    expect(result).toEqual([
      { merchantKey: 'STORE', type: 'EXPENSE', categoryId: 'newer' },
    ]);
    expect(
      await merchant.findLatest({
        workspaceId: 'another-workspace',
        keys: [{ merchantKey: 'STORE', type: TransactionType.EXPENSE }],
      }),
    ).toEqual([]);
    await client`UPDATE transactions SET title = 'Different shop' WHERE id = 'new'`;
    expect(
      await merchant.findLatest({
        workspaceId: 'ws-commit',
        keys: [{ merchantKey: 'STORE', type: TransactionType.EXPENSE }],
      }),
    ).toEqual([]);
  });

  it('resolves ten thousand merchant keys with fifty thousand history rows', async () => {
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, merchant_key, amount, date, type, status)
      SELECT 'history-' || n, 'ws-commit', 'account-commit', 'category-commit', 'STORE' || chr(65 + (n % 10000) / 676) || chr(65 + ((n % 10000) % 676) / 26) || chr(65 + (n % 10000) % 26), 'STORE' || chr(65 + (n % 10000) / 676) || chr(65 + ((n % 10000) % 676) / 26) || chr(65 + (n % 10000) % 26), 100, '2026-11-01', 'EXPENSE', 'COMPLETED'
      FROM generate_series(0, 49999) n`;
    const merchant = new DrizzleStatementMerchantRepository(database);
    const keys = Array.from({ length: 10000 }, (_, index) => ({
      merchantKey: `STORE${String.fromCharCode(65 + Math.floor(index / 676), 65 + Math.floor((index % 676) / 26), 65 + (index % 26))}`,
      type: TransactionType.EXPENSE as const,
    }));
    const result = await merchant.findLatest({
      workspaceId: 'ws-commit',
      keys,
    });
    expect(result).toHaveLength(10000);
    expect(result.every((row) => row.categoryId === 'category-commit')).toBe(
      true,
    );
  });

  it('clears an imported merchant key when the transaction title changes', async () => {
    await repository.execute(request());
    const [transaction] = await client`SELECT id FROM transactions`;
    const result = await transactionRepository.updateWithBalanceEffect(
      transaction.id,
      (current) => {
        const updated = current.updateDetails('Another merchant', null);
        if (updated.isLeft()) return left(updated.value);
        return right(current);
      },
      { actorId: 'user-commit' },
    );
    expect(result.isRight()).toBe(true);
    const [updated] = await client`SELECT merchant_key FROM transactions`;
    expect(updated.merchant_key).toBeNull();
  });

  it('rejects the same transaction from a different overlapping file', async () => {
    await repository.execute(request());
    const overlapping = Buffer.from(
      file.toString().replace('Example', 'Example changed'),
    );
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: overlapping,
        candidates,
      }),
    });
    await expect(
      repository.execute({ ...request(), file: overlapping, reviewToken }),
    ).rejects.toMatchObject({ name: 'StatementDuplicateRowError' });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance`;
    expect(state).toMatchObject({
      transactions: 1,
      batches: 1,
      balance: '10000',
    });
  });

  it('links an overlapping row to the transaction imported earlier', async () => {
    await repository.execute(request());
    const [transaction] =
      await client`SELECT id FROM transactions WHERE account_id = 'account-commit'`;
    const overlapping = Buffer.from(
      file.toString().replace('Example', 'Example changed'),
    );
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: overlapping,
        candidates,
      }),
    });
    const result = await repository.execute({
      ...request(),
      file: overlapping,
      reviewToken,
      decisions: [
        { nativeId: 'id-1', decision: 'link', transactionId: transaction.id },
      ],
    });
    expect(result).toMatchObject({ importedCount: 0, linkedCount: 1 });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_rows WHERE transaction_id = ${transaction.id}) AS linked`;
    expect(state).toEqual({ transactions: 1, linked: 2 });
  });

  it('keeps two transactions with the same date and amount in one file', async () => {
    const secondRow =
      '<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>id-2\n<MEMO>Other\n</STMTTRN>';
    const statement = Buffer.from(
      file.toString().replace('</BANKTRANLIST>', `${secondRow}</BANKTRANLIST>`),
    );
    const result = await repository.execute({
      ...request(),
      file: statement,
      reviewToken: token(statement),
      decisions: [
        { nativeId: 'id-1', decision: 'import', categoryId: 'category-commit' },
        { nativeId: 'id-2', decision: 'import', categoryId: 'category-commit' },
      ],
    });
    const [state] =
      await client`SELECT count(*)::int AS rows, count(DISTINCT source_key)::int AS keys FROM statement_import_rows WHERE batch_id = ${result.batchId}`;
    expect(state).toEqual({ rows: 2, keys: 2 });
  });

  it('does not duplicate a transaction when overlapping files are confirmed concurrently', async () => {
    const overlapping = Buffer.from(
      file.toString().replace('Example', 'Example changed'),
    );
    const results = await Promise.allSettled([
      repository.execute(request()),
      repository.execute({
        ...request(),
        file: overlapping,
        reviewToken: token(overlapping),
      }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches`;
    expect(state).toEqual({ transactions: 1, batches: 1 });
  });

  it('rejects a repeated transaction when a shorter export changes its occurrence', async () => {
    const secondRow =
      '<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>id-2\n<MEMO>Other\n</STMTTRN>';
    const statement = Buffer.from(
      file.toString().replace('</BANKTRANLIST>', `${secondRow}</BANKTRANLIST>`),
    );
    await repository.execute({
      ...request(),
      file: statement,
      reviewToken: token(statement),
      decisions: [
        { nativeId: 'id-1', decision: 'skip' },
        { nativeId: 'id-2', decision: 'import', categoryId: 'category-commit' },
      ],
    });
    const shortened = Buffer.from(
      file.toString().replace('id-1', 'id-2').replace('Example', 'Other'),
    );
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: shortened,
        candidates,
      }),
    });
    await expect(
      repository.execute({
        ...request(),
        file: shortened,
        reviewToken,
        decisions: [
          {
            nativeId: 'id-2',
            decision: 'import',
            categoryId: 'category-commit',
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementDuplicateRowError' });
    const [state] =
      await client`SELECT count(*)::int AS transactions FROM transactions`;
    expect(state.transactions).toBe(1);
  });

  it('requires review for a different transaction with the same date and amount', async () => {
    await repository.execute(request());
    const other = Buffer.from(
      file.toString().replace('id-1', 'id-2').replace('Example', 'Other'),
    );
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: other,
        candidates,
      }),
    });
    await expect(
      repository.execute({
        ...request(),
        file: other,
        reviewToken,
        decisions: [
          {
            nativeId: 'id-2',
            decision: 'import',
            categoryId: 'category-commit',
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementDuplicateRowError' });
    const result = await repository.execute({
      ...request(),
      file: other,
      reviewToken,
      decisions: [
        {
          nativeId: 'id-2',
          decision: 'import',
          categoryId: 'category-commit',
          confirmedDistinct: true,
        },
      ],
    });
    expect(result.importedCount).toBe(1);
    const [state] =
      await client`SELECT count(*)::int AS transactions FROM transactions`;
    expect(state.transactions).toBe(2);
    const [first] =
      await client`SELECT id FROM transactions WHERE title = 'Example'`;
    const linkFile = Buffer.from(
      other.toString().replace('id-2', 'id-3').replace('Other', 'Linked'),
    );
    const linkCandidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const linkToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: linkFile,
        candidates: linkCandidates,
      }),
    });
    const linked = await repository.execute({
      ...request(),
      file: linkFile,
      reviewToken: linkToken,
      decisions: [
        { nativeId: 'id-3', decision: 'link', transactionId: first.id },
      ],
    });
    expect(linked.linkedCount).toBe(1);
    const reexport = Buffer.from(
      other.toString().replace('Other', 'Other updated'),
    );
    const currentCandidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const newToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: reexport,
        candidates: currentCandidates,
      }),
    });
    await expect(
      repository.execute({
        ...request(),
        file: reexport,
        reviewToken: newToken,
        decisions: [
          {
            nativeId: 'id-2',
            decision: 'import',
            categoryId: 'category-commit',
            confirmedDistinct: true,
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementDuplicateRowError' });
  });

  it('rejects a distinct confirmation without an ambiguous candidate', async () => {
    await expect(
      repository.execute({
        ...request(),
        decisions: [
          {
            nativeId: 'id-1',
            decision: 'import',
            categoryId: 'category-commit',
            confirmedDistinct: true,
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementRowDecisionError' });
    const [state] =
      await client`SELECT count(*)::int AS transactions FROM transactions`;
    expect(state.transactions).toBe(0);
  });

  it('repairs cache after a committed import without repeating the transaction', async () => {
    const incrementCounter = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(1);
    const cache = {
      isEnabled: true,
      incrementCounter,
    } as unknown as CacheProvider;
    const service = new CommitStatementService(
      repository,
      new StatementCacheInvalidationService(cacheRepository, cache),
    );
    const first = await service.execute(request());
    expect(first.value).toMatchObject({
      replayed: false,
      cacheStatus: 'pending',
    });
    expect(await cacheRepository.findPending('ws-commit', 100)).toHaveLength(1);
    const second = await service.execute(request());
    expect(second.value).toMatchObject({
      replayed: true,
      cacheStatus: 'clean',
    });
    expect(await cacheRepository.findPending('ws-commit', 100)).toEqual([]);
    const [state] =
      await client`SELECT count(*)::int AS total FROM transactions WHERE account_id = 'account-commit'`;
    expect(state.total).toBe(1);
  });

  it('keeps the workspace revision after an account deletion and a replay does not change it', async () => {
    await repository.execute(request());
    const [first] =
      await client`SELECT revision FROM statement_import_revisions WHERE workspace_id = 'ws-commit'`;
    expect(first.revision).toEqual(expect.any(String));
    await repository.execute(request());
    const [replayed] =
      await client`SELECT revision FROM statement_import_revisions WHERE workspace_id = 'ws-commit'`;
    expect(replayed.revision).toBe(first.revision);
    const nextFile = Buffer.from(
      file.toString().replace('id-1', 'id-2').replace('-10.00', '-30.00'),
    );
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const nextToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file: nextFile,
        candidates,
        suggestions: [
          {
            merchantKey: 'EXAMPLE',
            type: TransactionType.EXPENSE,
            categoryId: 'category-commit',
          },
        ],
      }),
    });
    await repository.execute({
      ...request(),
      file: nextFile,
      reviewToken: nextToken,
      decisions: [
        { nativeId: 'id-2', decision: 'import', categoryId: 'category-commit' },
      ],
    });
    const [next] =
      await client`SELECT revision FROM statement_import_revisions WHERE workspace_id = 'ws-commit'`;
    expect(next.revision).not.toBe(first.revision);
    await client`DELETE FROM accounts WHERE id = 'account-commit'`;
    const [afterDeletion] =
      await client`SELECT revision FROM statement_import_revisions WHERE workspace_id = 'ws-commit'`;
    expect(afterDeletion.revision).toBe(next.revision);
  });

  it('keeps a committed revision when two accounts import concurrently', async () => {
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('account-second', 'ws-commit', 'Second', 'CHECKING', 10000)`;
    const secondFingerprint = statementPreviewFingerprint({
      workspaceId: 'ws-commit',
      accountId: 'account-second',
      balanceCents: 10_000n,
      timezone: 'America/Sao_Paulo',
      file,
      candidates: [],
    });
    const secondToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-second',
      fingerprint: secondFingerprint,
    });
    const results = await Promise.all([
      repository.execute(request()),
      repository.execute({
        ...request(),
        accountId: 'account-second',
        reviewToken: secondToken,
      }),
    ]);
    const [revision] =
      await client`SELECT revision FROM statement_import_revisions WHERE workspace_id = 'ws-commit'`;
    expect(results.map((result) => result.batchId)).toContain(
      revision.revision,
    );
    const [pending] =
      await client`SELECT count(*)::int AS total FROM statement_cache_invalidations WHERE workspace_id = 'ws-commit'`;
    expect(pending.total).toBe(2);
  });

  it('reads fresh data across clients when invalidation fails and Redis keys are evicted', async () => {
    const redisContainer = await new GenericContainer(
      'valkey/valkey:8.1-alpine',
    )
      .withExposedPorts(6379)
      .start();
    const previous = { enabled: env.REDIS_ENABLED, url: env.REDIS_URL };
    env.REDIS_ENABLED = true;
    env.REDIS_URL = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    const guard = new StatementCacheReadGuard(database);
    const writer = new RedisService({} as ConfigService, guard);
    const reader = new RedisService({} as ConfigService, guard);
    try {
      const deadline = Date.now() + 5000;
      while (!(await writer.ping()) || !(await reader.ping())) {
        if (Date.now() >= deadline)
          throw new Error('Valkey did not become ready');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const previousGeneration = await readLedgerGeneration(
        reader,
        'ws-commit',
      );
      expect(previousGeneration).not.toBeNull();
      const staleKey = buildCacheKey({
        route: 'test',
        version: 'v1',
        workspaceId: 'ws-commit',
        generations: { ledger: previousGeneration },
      });
      await reader.set(staleKey!, JSON.stringify({ value: 'old' }), 1800);
      jest
        .spyOn(writer, 'incrementCounter')
        .mockImplementationOnce(async () => null);
      const service = new CommitStatementService(
        repository,
        new StatementCacheInvalidationService(cacheRepository, writer),
      );
      const first = await service.execute(request());
      expect(first.value).toMatchObject({
        replayed: false,
        cacheStatus: 'pending',
      });
      await reader.del('cache-gen:report:ws-commit');
      const guardedGeneration = await readLedgerGeneration(reader, 'ws-commit');
      expect(guardedGeneration).toBeNull();
      expect(
        await readLedgerGeneration(reader, 'other-workspace'),
      ).not.toBeNull();
      const guardedKey = buildCacheKey({
        route: 'test',
        version: 'v1',
        workspaceId: 'ws-commit',
        generations: { ledger: guardedGeneration },
      });
      const observed = await readThrough({
        cache: reader,
        key: guardedKey,
        ttlSeconds: 1800,
        load: async () => right({ value: 'fresh' }),
      });
      expect(observed.value).toEqual({ value: 'fresh' });
      const retry = await service.execute(request());
      expect(retry.value).toMatchObject({
        replayed: true,
        cacheStatus: 'clean',
      });
      expect(await readLedgerGeneration(reader, 'ws-commit')).not.toBe(
        previousGeneration,
      );
      const [state] =
        await client`SELECT count(*)::int AS total FROM transactions WHERE account_id = 'account-commit'`;
      expect(state.total).toBe(1);
    } finally {
      writer.onModuleDestroy();
      reader.onModuleDestroy();
      env.REDIS_ENABLED = previous.enabled;
      env.REDIS_URL = previous.url;
      await redisContainer.stop();
    }
  });

  it('applies the net effect when requested', async () => {
    await repository.execute({ ...request(), balanceMode: 'apply' });
    const [state] =
      await client`SELECT (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance, (SELECT sum(delta) FROM balance_movements WHERE account_id = 'account-commit') AS movements`;
    expect(Number(state.balance)).toBe(9000);
    expect(Number(state.movements)).toBe(9000);
  });

  it('anchors the historical cash and net worth charts to the preserved current balance', async () => {
    await repository.execute(request());
    const result = await evolution.execute({
      sub: 'user-commit',
      workspaceId: 'ws-commit',
      period: '7d',
    });
    expect(result.isRight()).toBe(true);
    if (result.isLeft()) throw result.value;
    expect(
      result.value.evolution.find((day) => day.date === '2026-11-30'),
    ).toMatchObject({ expense: 10, balance: 100 });
    expect(result.value.evolution.at(-1)?.balance).toBe(100);
    expect(result.value.netWorth.at(-1)?.balance).toBe(100);
  });

  it('imports an expense without a chosen category as A classificar', async () => {
    await repository.execute({
      ...request(),
      decisions: [{ nativeId: 'id-1', decision: 'import' }],
    });
    const [row] =
      await client`SELECT c.name, c.type, c.is_system_category FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.account_id = 'account-commit'`;
    expect(row).toMatchObject({
      name: 'A classificar',
      type: 'EXPENSE',
      is_system_category: true,
    });
    const [imported] =
      await client`SELECT category_source FROM statement_import_rows`;
    expect(imported.category_source).toBe('pending');
    const [balance] =
      await client`SELECT balance FROM accounts WHERE id = 'account-commit'`;
    expect(Number(balance.balance)).toBe(10000);
    const ledger = await projection.findMonthLedger({
      workspaceId: 'ws-commit',
      timezone: 'America/Sao_Paulo',
      range: {
        start: new Date('2026-11-01T03:00:00Z'),
        end: new Date('2026-12-01T02:59:59Z'),
      },
      currentMonthStart: new Date('2026-12-01T03:00:00Z'),
    });
    expect(ledger).toEqual([
      expect.objectContaining({
        key: '2026-11',
        totalExpense: 1000,
        completedCount: 1,
      }),
    ]);
    const report = await transactionRepository.getTopExpensesByCategory({
      workspaceId: 'ws-commit',
      startDate: new Date('2026-11-01T03:00:00Z'),
      endDate: new Date('2026-12-01T02:59:59Z'),
      pageSize: 10,
      isCurrentMonth: true,
    });
    expect(report.totalExpense).toBe(1000);
    expect(
      report.expenses.map((entry) => ({
        name: entry.categoryName,
        amount: entry.amount,
      })),
    ).toContainEqual({ name: 'A classificar', amount: 1000 });
  });

  it('uses a separate A classificar category for income', async () => {
    const incomeFile = Buffer.from(file.toString().replace('-10.00', '20.00'));
    await repository.execute({
      ...request(),
      file: incomeFile,
      reviewToken: token(incomeFile),
      decisions: [{ nativeId: 'id-1', decision: 'import' }],
    });
    const [row] =
      await client`SELECT t.amount, t.type, c.name, c.type AS category_type FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.account_id = 'account-commit'`;
    expect(row).toMatchObject({
      type: 'INCOME',
      name: 'A classificar',
      category_type: 'INCOME',
    });
    expect(Number(row.amount)).toBe(2000);
    const ledger = await projection.findMonthLedger({
      workspaceId: 'ws-commit',
      timezone: 'America/Sao_Paulo',
      range: {
        start: new Date('2026-11-01T03:00:00Z'),
        end: new Date('2026-12-01T02:59:59Z'),
      },
      currentMonthStart: new Date('2026-12-01T03:00:00Z'),
    });
    expect(ledger).toEqual([
      expect.objectContaining({
        key: '2026-11',
        totalIncome: 2000,
        completedCount: 1,
      }),
    ]);
  });

  it('creates the unclassified category once across concurrent accounts', async () => {
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('account-second', 'ws-commit', 'Second', 'CHECKING', 5000)`;
    const secondFile = Buffer.from(
      file.toString().replace('FITID>id-1', 'FITID>id-2'),
    );
    const secondFingerprint = statementPreviewFingerprint({
      workspaceId: 'ws-commit',
      accountId: 'account-second',
      balanceCents: 5000n,
      timezone: 'America/Sao_Paulo',
      file: secondFile,
      candidates: [],
    });
    const secondToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-second',
      fingerprint: secondFingerprint,
    });
    const first = {
      ...request(),
      decisions: [{ nativeId: 'id-1', decision: 'import' as const }],
    };
    const second = {
      ...request(),
      accountId: 'account-second',
      file: secondFile,
      reviewToken: secondToken,
      decisions: [{ nativeId: 'id-2', decision: 'import' as const }],
    };
    await Promise.all([repository.execute(first), repository.execute(second)]);
    const id = UNCLASSIFIED_CATEGORIES.expense.id;
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM categories WHERE id = ${id}) AS categories, (SELECT count(*)::int FROM transactions WHERE category_id = ${id}) AS transactions`;
    expect(state).toMatchObject({ categories: 1, transactions: 2 });
  });

  it('refuses to reuse an incompatible reserved category id', async () => {
    const id = UNCLASSIFIED_CATEGORIES.expense.id;
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES (${id}, 'ws-commit', 'Different', 'EXPENSE')`;
    await expect(
      repository.execute({
        ...request(),
        decisions: [{ nativeId: 'id-1', decision: 'import' }],
      }),
    ).rejects.toMatchObject({ name: 'StatementRowDecisionError' });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches`;
    expect(state).toMatchObject({ transactions: 0, batches: 0 });
  });

  it.each([
    ['apply', 10000],
    ['preserve_current', 11000],
  ] as const)(
    'reverses an imported transaction after %s',
    async (balanceMode, expectedBalance) => {
      await repository.execute({ ...request(), balanceMode });
      const [transaction] =
        await client`SELECT id FROM transactions WHERE account_id = 'account-commit'`;
      const result = await transactionRepository.deleteWithBalanceEffect(
        transaction.id,
        { actorId: 'user-commit' },
      );
      expect(result.isRight()).toBe(true);
      const [state] =
        await client`SELECT (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance, (SELECT sum(delta) FROM balance_movements WHERE account_id = 'account-commit') AS movements`;
      expect(Number(state.balance)).toBe(expectedBalance);
      expect(Number(state.movements)).toBe(expectedBalance);
    },
  );

  it('releases the import identity when its transaction is deleted', async () => {
    await repository.execute(request());
    const [transaction] =
      await client`SELECT id FROM transactions WHERE account_id = 'account-commit'`;
    const deleted = await transactionRepository.deleteWithBalanceEffect(
      transaction.id,
      { actorId: 'user-commit' },
    );
    expect(deleted.isRight()).toBe(true);
    const [row] = await client`SELECT status FROM statement_import_rows`;
    expect(row.status).toBe('released');
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 11_000n,
        timezone: 'America/Sao_Paulo',
        file,
        candidates: [],
        historyVersion: 1,
      }),
    });
    const importedAgain = await repository.execute({
      ...request(),
      reviewToken,
    });
    expect(importedAgain.replayed).toBe(false);
    const [state] =
      await client`SELECT count(*)::int AS transactions FROM transactions`;
    expect(state.transactions).toBe(1);
  });

  it('does not reimport after deletion when an old confirmation is retried', async () => {
    const original = request();
    await repository.execute(original);
    const [transaction] =
      await client`SELECT id FROM transactions WHERE account_id = 'account-commit'`;
    await transactionRepository.deleteWithBalanceEffect(transaction.id, {
      actorId: 'user-commit',
    });
    await client`UPDATE accounts SET balance = 10000 WHERE id = 'account-commit'`;
    await expect(repository.execute(original)).rejects.toMatchObject({
      name: 'StatementPreviewChangedError',
    });
    const [state] =
      await client`SELECT count(*)::int AS transactions FROM transactions`;
    expect(state.transactions).toBe(0);
  });

  it('records cache repair after a linked transaction is deleted', async () => {
    const batch = await repository.execute(request());
    const [transaction] =
      await client`SELECT id FROM transactions WHERE account_id = 'account-commit'`;
    await transactionRepository.deleteWithBalanceEffect(transaction.id, {
      actorId: 'user-commit',
    });
    await cacheRepository.acknowledge('ws-commit', [batch.batchId]);
    const [state] =
      await client`SELECT cache_invalidated_at IS NOT NULL AS repaired FROM statement_import_batches WHERE id = ${batch.batchId}`;
    expect(state.repaired).toBe(true);
  });

  it('rolls back all writes for a category outside the workspace', async () => {
    await expect(
      repository.execute({
        ...request(),
        decisions: [
          { nativeId: 'id-1', decision: 'import', categoryId: 'missing' },
        ],
      }),
    ).rejects.toThrow();
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance`;
    expect(state).toMatchObject({
      transactions: 0,
      batches: 0,
      balance: '10000',
    });
  });

  it('rejects a preview whose ledger candidates changed', async () => {
    const initial = request();
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status) VALUES ('existing', 'ws-commit', 'account-commit', 'category-commit', 'Example', 1000, '2026-11-30T12:00:00Z', 'EXPENSE', 'COMPLETED')`;
    await expect(repository.execute(initial)).rejects.toThrow();
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('rejects a preview after the account balance changes', async () => {
    await client`UPDATE accounts SET balance = 9999 WHERE id = 'account-commit'`;
    await expect(repository.execute(request())).rejects.toMatchObject({
      name: 'StatementPreviewChangedError',
    });
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('rejects confirmation without a valid signed preview', async () => {
    await expect(
      repository.execute({ ...request(), reviewToken: 'invalid' }),
    ).rejects.toMatchObject({ name: 'StatementBatchStateError' });
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('rejects a preview signed for another user', async () => {
    const reviewToken = tokens.issue({
      actorId: 'other-user',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: fingerprint(),
    });
    await expect(
      repository.execute({ ...request(), reviewToken }),
    ).rejects.toMatchObject({ name: 'StatementBatchStateError' });
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('rejects confirmation after the session switches to another workspace', async () => {
    await client`INSERT INTO workspaces (id, name, time_zone) VALUES ('ws-other', 'Other', 'America/Sao_Paulo')`;
    await client`INSERT INTO workspace_users (id, workspace_id, user_id, role) VALUES ('member-other', 'ws-other', 'user-commit', 'USER')`;
    await expect(
      repository.execute({ ...request(), workspaceId: 'ws-other' }),
    ).rejects.toMatchObject({ name: 'UnauthorizedError' });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance`;
    expect(state).toMatchObject({
      transactions: 0,
      batches: 0,
      balance: '10000',
    });
  });

  it('rejects a repeated decision for one row', async () => {
    const input = request();
    await expect(
      repository.execute({
        ...input,
        decisions: [...input.decisions, ...input.decisions],
      }),
    ).rejects.toMatchObject({ name: 'StatementRowDecisionError' });
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('rejects a user who lost permission before confirmation', async () => {
    await client`UPDATE workspace_users SET role = 'VIEWER' WHERE user_id = 'user-commit'`;
    await expect(repository.execute(request())).rejects.toThrow();
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('does not record a card payment as an ordinary expense', async () => {
    const id = SYSTEM_CATEGORY.CREDIT_CARD_PAYMENT.id;
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category, is_hidden) VALUES (${id}, NULL, 'Card payment', 'EXPENSE', true, false) ON CONFLICT (id) DO UPDATE SET is_hidden = false`;
    await expect(
      repository.execute({
        ...request(),
        decisions: [{ nativeId: 'id-1', decision: 'import', categoryId: id }],
      }),
    ).rejects.toThrow();
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('requires an explicit unrelated confirmation for a matching card payment', async () => {
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('card-commit', 'ws-commit', 'Card', 'CREDIT_CARD')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, destination_account_id, category_id, title, amount, date, type, status) VALUES ('card-match', 'ws-commit', 'account-commit', 'card-commit', 'category-commit', 'Invoice', 1000, '2026-11-29T12:00:00Z', 'TRANSFER', 'COMPLETED')`;
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const current = statementPreviewFingerprint({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      balanceCents: 10_000n,
      timezone: 'America/Sao_Paulo',
      file,
      candidates,
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: current,
    });
    const input = { ...request(), reviewToken };
    await expect(repository.execute(input)).rejects.toMatchObject({
      name: 'StatementPaymentReviewError',
    });
    const result = await repository.execute({
      ...input,
      decisions: [{ ...input.decisions[0], confirmedOrdinary: true }],
    });
    expect(result.replayed).toBe(false);
  });

  it('links a confirmed existing payment without adding a transaction or changing balances', async () => {
    await client`INSERT INTO accounts (id, workspace_id, name, type) VALUES ('card-commit', 'ws-commit', 'Card', 'CREDIT_CARD')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, destination_account_id, category_id, title, amount, date, type, status) VALUES ('card-match', 'ws-commit', 'account-commit', 'card-commit', 'category-commit', 'Invoice', 1000, '2026-11-29T12:00:00Z', 'TRANSFER', 'COMPLETED')`;
    const candidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const current = statementPreviewFingerprint({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      balanceCents: 10_000n,
      timezone: 'America/Sao_Paulo',
      file,
      candidates,
    });
    const reviewToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: current,
    });
    const input = {
      ...request(),
      reviewToken,
      balanceMode: 'apply' as const,
      decisions: [
        {
          nativeId: 'id-1',
          decision: 'link' as const,
          transactionId: 'card-match',
        },
      ],
    };
    await expect(
      repository.execute({
        ...input,
        decisions: [{ ...input.decisions[0], transactionId: 'not-a-match' }],
      }),
    ).rejects.toThrow();
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status) VALUES ('wrong-amount', 'ws-commit', 'account-commit', 'category-commit', 'Other', 2300, '2026-11-30T03:00:00Z', 'EXPENSE', 'COMPLETED')`;
    const allCandidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const tokenWithOther = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file,
        candidates: allCandidates,
      }),
    });
    await expect(
      repository.execute({
        ...input,
        reviewToken: tokenWithOther,
        decisions: [{ ...input.decisions[0], transactionId: 'wrong-amount' }],
      }),
    ).rejects.toMatchObject({ name: 'StatementRowDecisionError' });
    await client`DELETE FROM transactions WHERE id = 'wrong-amount'`;
    await client`UPDATE transactions SET status = 'PENDING' WHERE id = 'card-match'`;
    const pendingCandidates = await candidateRepository.findCandidates({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
    const pendingToken = tokens.issue({
      actorId: 'user-commit',
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      fingerprint: statementPreviewFingerprint({
        workspaceId: 'ws-commit',
        accountId: 'account-commit',
        balanceCents: 10_000n,
        timezone: 'America/Sao_Paulo',
        file,
        candidates: pendingCandidates,
      }),
    });
    await expect(
      repository.execute({ ...input, reviewToken: pendingToken }),
    ).rejects.toThrow();
    await client`UPDATE transactions SET status = 'COMPLETED' WHERE id = 'card-match'`;
    const result = await repository.execute(input);
    expect(result.replayed).toBe(false);
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance, (SELECT transaction_id FROM statement_import_rows LIMIT 1) AS linked`;
    expect(state).toMatchObject({ transactions: 1, linked: 'card-match' });
    expect(Number(state.balance)).toBe(10000);
  });

  it('requires explicit review of a possible invoice payment with no matching transaction', async () => {
    const invoiceFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Pagamento Fatura'),
    );
    const input = {
      ...request(),
      file: invoiceFile,
      reviewToken: token(invoiceFile),
    };
    await expect(repository.execute(input)).rejects.toMatchObject({
      name: 'StatementPaymentReviewError',
    });
    const result = await repository.execute({
      ...input,
      decisions: [{ ...input.decisions[0], confirmedOrdinary: true }],
    });
    expect(result.replayed).toBe(false);
  });

  it.each([
    ['apply', 'apply', 9000, 6000],
    ['apply', 'preserve_current', 9000, 5000],
    ['preserve_current', 'apply', 10000, 6000],
    ['preserve_current', 'preserve_current', 10000, 5000],
  ] as const)(
    'imports an investment transfer with balance modes %s / %s',
    async (
      balanceMode,
      investmentBalanceMode,
      checkingBalance,
      investmentBalance,
    ) => {
      await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
      await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
      const investmentFile = Buffer.from(
        file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
      );
      await repository.execute({
        ...request(),
        file: investmentFile,
        reviewToken: token(investmentFile),
        balanceMode,
        decisions: [
          {
            nativeId: 'id-1',
            decision: 'transfer',
            investmentAccountId: 'reserve',
            investmentBalanceMode,
            expectedInvestmentBalanceCents: 5000,
          },
        ],
      });
      const [transfer] =
        await client`SELECT type, account_id, destination_account_id, category_id FROM transactions`;
      expect(transfer).toMatchObject({
        type: 'TRANSFER',
        account_id: 'account-commit',
        destination_account_id: 'reserve',
        category_id: SYSTEM_CATEGORY.TRANSFER.id,
      });
      const balances =
        await client`SELECT id, balance::int FROM accounts ORDER BY id`;
      expect(balances).toEqual([
        { id: 'account-commit', balance: checkingBalance },
        { id: 'reserve', balance: investmentBalance },
      ]);
    },
  );

  it('imports a redemption from investment into the checking account', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
    const investmentFile = Buffer.from(
      file
        .toString()
        .replace('TRNAMT>-10.00', 'TRNAMT>10.00')
        .replace('MEMO>Example', 'MEMO>Resgate: reserva'),
    );
    await repository.execute({
      ...request(),
      file: investmentFile,
      reviewToken: token(investmentFile),
      balanceMode: 'apply',
      decisions: [
        {
          nativeId: 'id-1',
          decision: 'transfer',
          investmentAccountId: 'reserve',
          investmentBalanceMode: 'apply',
          expectedInvestmentBalanceCents: 5000,
        },
      ],
    });
    const [transfer] =
      await client`SELECT type, account_id, destination_account_id FROM transactions`;
    expect(transfer).toMatchObject({
      type: 'TRANSFER',
      account_id: 'reserve',
      destination_account_id: 'account-commit',
    });
    const balances =
      await client`SELECT id, balance::int FROM accounts ORDER BY id`;
    expect(balances).toEqual([
      { id: 'account-commit', balance: 11000 },
      { id: 'reserve', balance: 4000 },
    ]);
  });

  it.each([
    ['apply', 'apply', 10000, 5000],
    ['apply', 'preserve_current', 10000, 4000],
    ['preserve_current', 'apply', 11000, 5000],
    ['preserve_current', 'preserve_current', 11000, 4000],
  ] as const)(
    'reverses an imported investment transfer after balance modes %s / %s',
    async (
      balanceMode,
      investmentBalanceMode,
      checkingBalance,
      investmentBalance,
    ) => {
      await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
      await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
      const investmentFile = Buffer.from(
        file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
      );
      const input = {
        ...request(),
        file: investmentFile,
        reviewToken: token(investmentFile),
        balanceMode,
        decisions: [
          {
            nativeId: 'id-1',
            decision: 'transfer' as const,
            investmentAccountId: 'reserve',
            investmentBalanceMode,
            expectedInvestmentBalanceCents: 5000,
          },
        ],
      };
      expect((await repository.execute(input)).replayed).toBe(false);
      expect((await repository.execute(input)).replayed).toBe(true);
      const [transaction] = await client`SELECT id FROM transactions`;
      const deleted = await transactionRepository.deleteWithBalanceEffect(
        transaction.id,
        { actorId: 'user-commit' },
      );
      expect(deleted.isRight()).toBe(true);
      const balances =
        await client`SELECT id, balance::int FROM accounts ORDER BY id`;
      expect(balances).toEqual([
        { id: 'account-commit', balance: checkingBalance },
        { id: 'reserve', balance: investmentBalance },
      ]);
      const [row] = await client`SELECT status FROM statement_import_rows`;
      expect(row.status).toBe('released');
    },
  );

  it('adjusts both balances when an imported investment transfer is edited', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
    const investmentFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
    );
    await repository.execute({
      ...request(),
      file: investmentFile,
      reviewToken: token(investmentFile),
      decisions: [
        {
          nativeId: 'id-1',
          decision: 'transfer',
          investmentAccountId: 'reserve',
          investmentBalanceMode: 'preserve_current',
          expectedInvestmentBalanceCents: 5000,
        },
      ],
    });
    const [transaction] = await client`SELECT id FROM transactions`;
    const result = await transactionRepository.updateWithBalanceEffect(
      transaction.id,
      (current) =>
        Transaction.create(
          {
            workspaceId: current.workspaceId,
            accountId: current.accountId,
            destinationAccountId: current.destinationAccountId,
            categoryId: current.categoryId,
            title: current.title,
            amount: 1500n,
            date: current.date,
            type: current.type,
            status: current.status,
          },
          current.id,
        ),
      { actorId: 'user-commit' },
    );
    expect(result.isRight()).toBe(true);
    const balances =
      await client`SELECT id, balance::int FROM accounts ORDER BY id`;
    expect(balances).toEqual([
      { id: 'account-commit', balance: 9500 },
      { id: 'reserve', balance: 5500 },
    ]);
  });

  it('allows the user to choose an investment transfer when the bank description is not recognized', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
    await repository.execute({
      ...request(),
      decisions: [
        {
          nativeId: 'id-1',
          decision: 'transfer',
          investmentAccountId: 'reserve',
          investmentBalanceMode: 'preserve_current',
          expectedInvestmentBalanceCents: 5000,
        },
      ],
    });
    const [transfer] =
      await client`SELECT type, destination_account_id FROM transactions`;
    expect(transfer).toMatchObject({
      type: 'TRANSFER',
      destination_account_id: 'reserve',
    });
  });

  it('rejects a changed investment balance without creating any transfer', async () => {
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5100)`;
    const investmentFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
    );
    await expect(
      repository.execute({
        ...request(),
        file: investmentFile,
        reviewToken: token(investmentFile),
        decisions: [
          {
            nativeId: 'id-1',
            decision: 'transfer',
            investmentAccountId: 'reserve',
            investmentBalanceMode: 'apply',
            expectedInvestmentBalanceCents: 5000,
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementBalanceChangedError' });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches`;
    expect(state).toEqual({ transactions: 0, batches: 0 });
  });

  it('rejects an investment account belonging to another workspace', async () => {
    await client`INSERT INTO workspaces (id, name, time_zone) VALUES ('other', 'Other', 'America/Sao_Paulo')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'other', 'Reserva', 'INVESTMENT', 5000)`;
    const investmentFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
    );
    await expect(
      repository.execute({
        ...request(),
        file: investmentFile,
        reviewToken: token(investmentFile),
        decisions: [
          {
            nativeId: 'id-1',
            decision: 'transfer',
            investmentAccountId: 'reserve',
            investmentBalanceMode: 'apply',
            expectedInvestmentBalanceCents: 5000,
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'UnauthorizedError' });
    const [state] =
      await client`SELECT count(*)::int AS transactions FROM transactions`;
    expect(state.transactions).toBe(0);
  });

  it('rolls back the transfer and both balances when updating the investment account fails', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
    await client`CREATE FUNCTION fail_investment_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = 'reserve' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$`;
    await client`CREATE TRIGGER fail_investment_update BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION fail_investment_update()`;
    const investmentFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
    );
    try {
      await expect(
        repository.execute({
          ...request(),
          file: investmentFile,
          reviewToken: token(investmentFile),
          balanceMode: 'apply',
          decisions: [
            {
              nativeId: 'id-1',
              decision: 'transfer',
              investmentAccountId: 'reserve',
              investmentBalanceMode: 'apply',
              expectedInvestmentBalanceCents: 5000,
            },
          ],
        }),
      ).rejects.toBeDefined();
      const [state] =
        await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches, (SELECT balance::int FROM accounts WHERE id = 'account-commit') AS checking, (SELECT balance::int FROM accounts WHERE id = 'reserve') AS investment`;
      expect(state).toEqual({
        transactions: 0,
        batches: 0,
        checking: 10000,
        investment: 5000,
      });
    } finally {
      await client`DROP TRIGGER fail_investment_update ON accounts`;
      await client`DROP FUNCTION fail_investment_update()`;
    }
  });

  it('rejects a redemption that would overdraw the investment account', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 500)`;
    const investmentFile = Buffer.from(
      file
        .toString()
        .replace('TRNAMT>-10.00', 'TRNAMT>10.00')
        .replace('MEMO>Example', 'MEMO>Resgate: reserva'),
    );
    await expect(
      repository.execute({
        ...request(),
        file: investmentFile,
        reviewToken: token(investmentFile),
        balanceMode: 'apply',
        decisions: [
          {
            nativeId: 'id-1',
            decision: 'transfer',
            investmentAccountId: 'reserve',
            investmentBalanceMode: 'apply',
            expectedInvestmentBalanceCents: 500,
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'StatementRowDecisionError' });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT balance::int FROM accounts WHERE id = 'account-commit') AS checking, (SELECT balance::int FROM accounts WHERE id = 'reserve') AS investment`;
    expect(state).toEqual({
      transactions: 0,
      checking: 10000,
      investment: 500,
    });
  });

  it('handles separate investment destinations and an ordinary investment expense in one import', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000), ('broker', 'ws-commit', 'Corretora', 'INVESTMENT', 3000)`;
    const statementRows = [
      '<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>a\n<MEMO>Aplicação: reserva\n</STMTTRN>',
      '<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-20.00\n<FITID>b\n<MEMO>Aplicação: corretora\n</STMTTRN>',
      '<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-30.00\n<FITID>c\n<MEMO>Aplicação: bolsa\n</STMTTRN>',
    ].join('');
    const investmentFile = Buffer.from(
      `<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST>${statementRows}</BANKTRANLIST></OFX>`,
    );
    const input = {
      ...request(),
      file: investmentFile,
      reviewToken: token(investmentFile),
      balanceMode: 'apply' as const,
      decisions: [
        {
          nativeId: 'a',
          decision: 'transfer' as const,
          investmentAccountId: 'reserve',
          investmentBalanceMode: 'apply' as const,
          expectedInvestmentBalanceCents: 5000,
        },
        {
          nativeId: 'b',
          decision: 'transfer' as const,
          investmentAccountId: 'broker',
          investmentBalanceMode: 'apply' as const,
          expectedInvestmentBalanceCents: 3000,
        },
        {
          nativeId: 'c',
          decision: 'import' as const,
          categoryId: 'category-commit',
          confirmedOrdinary: true,
        },
      ],
    };
    const results = await Promise.all([
      repository.execute(input),
      repository.execute(input),
    ]);
    expect(results.map((result) => result.replayed).sort()).toEqual([
      false,
      true,
    ]);
    const balances =
      await client`SELECT id, balance::int FROM accounts ORDER BY id`;
    expect(balances).toEqual([
      { id: 'account-commit', balance: 4000 },
      { id: 'broker', balance: 5000 },
      { id: 'reserve', balance: 6000 },
    ]);
    const types =
      await client`SELECT type, count(*)::int AS total FROM transactions GROUP BY type ORDER BY type`;
    expect(types).toEqual([
      { type: 'EXPENSE', total: 1 },
      { type: 'TRANSFER', total: 2 },
    ]);
  });

  it('keeps investment transfers out of expenses and preserves total net worth', async () => {
    await client`INSERT INTO categories (id, workspace_id, name, type, is_system_category) VALUES (${SYSTEM_CATEGORY.TRANSFER.id}, NULL, 'Transfer', 'TRANSFER', true)`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES ('reserve', 'ws-commit', 'Reserva', 'INVESTMENT', 5000)`;
    const investmentFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Aplicação: reserva'),
    );
    await repository.execute({
      ...request(),
      file: investmentFile,
      reviewToken: token(investmentFile),
      decisions: [
        {
          nativeId: 'id-1',
          decision: 'transfer',
          investmentAccountId: 'reserve',
          investmentBalanceMode: 'preserve_current',
          expectedInvestmentBalanceCents: 5000,
        },
      ],
    });
    const report = await evolution.execute({
      sub: 'user-commit',
      workspaceId: 'ws-commit',
      period: '7d',
    });
    expect(report.isRight()).toBe(true);
    if (report.isLeft()) throw report.value;
    expect(report.value.evolution.at(-1)?.balance).toBe(100);
    expect(report.value.netWorth.at(-1)?.balance).toBe(150);
    const totals = await transactionRepository.sumTransactionsByWorkspaceId({
      workspaceId: 'ws-commit',
    });
    expect(totals).toMatchObject({
      count: 1,
      incomeCents: 0,
      expenseCents: 0,
      transferCents: 1000,
    });
    const ledger = await projection.findMonthLedger({
      workspaceId: 'ws-commit',
      timezone: 'America/Sao_Paulo',
      range: {
        start: new Date('2026-11-01T03:00:00Z'),
        end: new Date('2026-12-01T02:59:59Z'),
      },
      currentMonthStart: new Date('2026-12-01T03:00:00Z'),
    });
    expect(ledger.every((entry) => entry.totalExpense === 0)).toBe(true);
  });

  it('requires explicit review of a possible investment transfer', async () => {
    const investmentFile = Buffer.from(
      file.toString().replace('MEMO>Example', 'MEMO>Aplicação: investimento'),
    );
    const input = {
      ...request(),
      file: investmentFile,
      reviewToken: token(investmentFile),
    };
    await expect(repository.execute(input)).rejects.toMatchObject({
      name: 'StatementPaymentReviewError',
    });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance`;
    expect(state).toMatchObject({ transactions: 0, balance: '10000' });
    await repository.execute({
      ...input,
      decisions: [{ ...input.decisions[0], confirmedOrdinary: true }],
    });
    const [transaction] = await client`SELECT merchant_key FROM transactions`;
    expect(transaction.merchant_key).toBeNull();
  });

  it('rejects a posted bank transaction dated in the future', async () => {
    const futureFile = Buffer.from(
      file.toString().replace('20261130', '20990101'),
    );
    await expect(
      repository.execute({
        ...request(),
        file: futureFile,
        reviewToken: token(futureFile),
      }),
    ).rejects.toMatchObject({ name: 'StatementFutureDateError' });
    const [state] =
      await client`SELECT count(*)::int AS batches FROM statement_import_batches`;
    expect(state.batches).toBe(0);
  });

  it('rolls back the whole import when a later insertion fails', async () => {
    const rows = Array.from(
      { length: 1001 },
      (_, index) =>
        `<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>row-${index}\n<MEMO>${index === 1000 ? 'Force failure' : 'Example'}\n</STMTTRN>`,
    ).join('');
    const largeFile = Buffer.from(
      `<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST>${rows}</BANKTRANLIST></OFX>`,
    );
    const input = {
      ...request(),
      file: largeFile,
      reviewToken: token(largeFile),
      decisions: Array.from({ length: 1001 }, (_, index) => ({
        nativeId: `row-${index}`,
        decision: 'import' as const,
      })),
    };
    await client`CREATE FUNCTION fail_test_import() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.title = 'Force failure' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$`;
    await client`CREATE TRIGGER fail_test_import BEFORE INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION fail_test_import()`;
    try {
      await expect(repository.execute(input)).rejects.toMatchObject({
        cause: { message: 'test failure' },
      });
      const [state] =
        await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_batches) AS batches, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance`;
      expect(state.transactions).toBe(0);
      expect(state.batches).toBe(0);
      const [outbox] =
        await client`SELECT count(*)::int AS total FROM statement_cache_invalidations`;
      expect(outbox.total).toBe(0);
      const [revision] =
        await client`SELECT count(*)::int AS total FROM statement_import_revisions`;
      expect(revision.total).toBe(0);
      expect(Number(state.balance)).toBe(10000);
      const id = UNCLASSIFIED_CATEGORIES.expense.id;
      const [categories] =
        await client`SELECT count(*)::int AS total FROM categories WHERE id = ${id}`;
      expect(categories.total).toBe(0);
    } finally {
      await client`DROP TRIGGER fail_test_import ON transactions`;
      await client`DROP FUNCTION fail_test_import()`;
    }
  });

  it('commits the maximum supported statement in bounded batches', async () => {
    await client`INSERT INTO statement_import_batches (id, account_id, file_hash, bank, status, expires_at) VALUES ('seed-batch', 'account-commit', 'seed', 'inter', 'committed', now())`;
    await client`INSERT INTO statement_import_rows (id, batch_id, account_id, row_number, date, amount_cents, description, source_key, status) SELECT 'seed-' || n, 'seed-batch', 'account-commit', n, '2026-11-30', n, 'Synthetic', 'seed-' || n, 'committed' FROM generate_series(1, 50000) AS n`;
    const rows = Array.from(
      { length: 10000 },
      (_, index) =>
        `<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-${index + 1}.00\n<FITID>bulk-${index}\n<MEMO>Example\n</STMTTRN>`,
    ).join('');
    const largeFile = Buffer.from(
      `<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST>${rows}</BANKTRANLIST></OFX>`,
    );
    const decisions = Array.from({ length: 10000 }, (_, index) => ({
      nativeId: `bulk-${index}`,
      decision: 'import' as const,
      categoryId: 'category-commit',
    }));
    await repository.execute({
      ...request(),
      file: largeFile,
      reviewToken: token(largeFile),
      decisions,
    });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM statement_import_rows WHERE status = 'committed') AS rows, (SELECT balance FROM accounts WHERE id = 'account-commit') AS balance`;
    expect(state.transactions).toBe(10000);
    expect(state.rows).toBe(60000);
    expect(Number(state.balance)).toBe(10000);
  });

  it('waits for account review before inserting a generated recurrence', async () => {
    await client`INSERT INTO recurring_transactions (id, workspace_id, account_id, category_id, type, title, amount, frequency, start_date) VALUES ('rule-commit', 'ws-commit', 'account-commit', 'category-commit', 'EXPENSE', 'Example', 1000, 'MONTHLY', '2026-11-30T12:00:00Z')`;
    const [raw] = await drizzle(client, { schema })
      .select()
      .from(schema.recurringTransactions);
    const rule = RecurringTransactionMapper.toDomain(raw);
    const transaction = Transaction.create({
      workspaceId: 'ws-commit',
      accountId: 'account-commit',
      categoryId: 'category-commit',
      title: 'Example',
      amount: 1000n,
      date: new Date('2026-11-30T12:00:00Z'),
      type: TransactionType.EXPENSE,
      status: TransactionStatus.PENDING,
      recurringId: 'rule-commit',
    });
    if (transaction.isLeft()) throw transaction.value;
    const connection = await client.reserve();
    let pending: Promise<unknown> | undefined;
    try {
      await connection`BEGIN`;
      const [backend] = await connection`SELECT pg_backend_pid() AS pid`;
      await connection`SELECT id FROM accounts WHERE id = 'account-commit' FOR UPDATE`;
      pending = recurringRepository.createGeneratedTransactions(
        [transaction.value],
        rule,
      );
      let waiting = false;
      for (let attempt = 0; attempt < 30 && !waiting; attempt += 1) {
        const [state] =
          await client`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${Number(backend.pid)} = ANY(pg_blocking_pids(pid))) AS waiting`;
        waiting = state.waiting;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(waiting).toBe(true);
    } finally {
      await connection`COMMIT`;
      connection.release();
      await pending;
    }
  });
});
