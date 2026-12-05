import {
  StatementWorker,
  type StatementWorkerRequest,
} from '@modules/statement-import/workload/statement-worker';
import { StatementAdmission } from '@modules/statement-import/workload/statement-admission';
import { StatementAdmissionGuard } from '@modules/statement-import/workload/statement-admission.guard';
import { UserRole } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { DrizzleStatementMerchantRepository } from '@infra/databases/drizzle/repositories/statement-merchant.repository';
import { DrizzleStatementCommitRepository } from '@infra/databases/drizzle/repositories/statement-commit.repository';
import { DrizzleStatementCacheInvalidationRepository } from '@infra/databases/drizzle/repositories/statement-cache-invalidation.repository';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { makeCheckingAccount } from '@modules/account/test-helpers/mock-factories';
import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { PreviewStatementController } from '@modules/statement-import/features/preview-statement/preview-statement.controller';
import { PreviewStatementService } from '@modules/statement-import/features/preview-statement/preview-statement.service';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
import { StatementMerchantRepository } from '@modules/statement-import/repositories/statement-merchant.repository';
import { StatementCommitRepository } from '@modules/statement-import/repositories/statement-commit.repository';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { type NextFunction, type Request, type Response } from 'express';
import { generateKeyPairSync } from 'node:crypto';
import { resolve } from 'node:path';
import postgres from 'postgres';
import request from 'supertest';
import { CommitStatementController } from './commit-statement.controller';
import { CommitStatementService } from './commit-statement.service';
import { GetStatementRevisionController } from '@modules/statement-import/features/get-statement-revision/get-statement-revision.controller';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { DrizzleStatementRevisionRepository } from '@infra/databases/drizzle/repositories/statement-revision.repository';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));
jest.setTimeout(180_000);
const accountId = '9b685c6f-59a7-49b4-a5c1-25535a1d7700';
const file = Buffer.from(
  '<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>id-1\n<MEMO>Example\n</STMTTRN></BANKTRANLIST></OFX>',
);

describe('statement preview and confirmation HTTP with PostgreSQL', () => {
  let app: INestApplication;
  let previewController: PreviewStatementController;
  let commitController: CommitStatementController;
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
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
    await client`INSERT INTO users (id, email, password_hash, name) VALUES ('user-http', 'http@example.com', 'hash', 'Test')`;
    await client`INSERT INTO workspaces (id, name, time_zone) VALUES ('ws-http', 'Test', 'America/Sao_Paulo')`;
    await client`INSERT INTO workspace_users (id, workspace_id, user_id, role) VALUES ('member-http', 'ws-http', 'user-http', 'USER')`;
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${accountId}, 'ws-http', 'Account', 'CHECKING', 10000)`;
    await client`INSERT INTO balance_movements (workspace_id, account_id, cause, delta, balance_after) VALUES ('ws-http', ${accountId}, 'OPENING', 10000, 10000)`;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const module = await Test.createTestingModule({
      controllers: [
        PreviewStatementController,
        CommitStatementController,
        GetStatementRevisionController,
      ],
      providers: [
        StatementAdmission,
        StatementAdmissionGuard,
        {
          provide: StatementWorker,
          useValue: {
            whenIdle: () => Promise.resolve(),
            execute: (job: StatementWorkerRequest) =>
              job.action === 'preview'
                ? previewController.executeLocally(
                    job.user,
                    { accountId: job.accountId },
                    { buffer: Buffer.from(job.file) },
                  )
                : commitController.executeLocally(
                    job.user,
                    { accountId: job.accountId },
                    job.raw,
                    { buffer: Buffer.from(job.file) },
                  ),
          },
        },
        PreviewStatementService,
        CommitStatementService,
        StatementPreviewTokenService,
        StatementCacheInvalidationService,
        {
          provide: StatementRevisionRepository,
          useClass: DrizzleStatementRevisionRepository,
        },
        { provide: DrizzleService, useValue: new DrizzleService(db) },
        { provide: DateProvider, useValue: new DayJsDateProvider() },
        {
          provide: JwtService,
          useValue: new JwtService({ privateKey, publicKey }),
        },
        {
          provide: AccountRepository,
          useValue: {
            findById: jest.fn().mockResolvedValue(
              makeCheckingAccount({
                id: accountId,
                workspaceId: 'ws-http',
                balance: 10000n,
              }),
            ),
          },
        },
        {
          provide: GetWorkspaceTimezoneService,
          useValue: {
            execute: jest.fn().mockResolvedValue('America/Sao_Paulo'),
          },
        },
        {
          provide: CacheProvider,
          useValue: {
            isEnabled: true,
            incrementCounter: jest.fn().mockResolvedValue(1),
          },
        },
        {
          provide: StatementCandidateRepository,
          useClass: DrizzleStatementCandidateRepository,
        },
        {
          provide: StatementMerchantRepository,
          useClass: DrizzleStatementMerchantRepository,
        },
        {
          provide: StatementCommitRepository,
          useClass: DrizzleStatementCommitRepository,
        },
        {
          provide: StatementCacheInvalidationRepository,
          useClass: DrizzleStatementCacheInvalidationRepository,
        },
      ],
    }).compile();
    previewController = module.get(PreviewStatementController);
    commitController = module.get(CommitStatementController);
    app = module.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        user: { workspaceId: 'ws-http', sub: 'user-http', role: UserRole.USER },
      });
      next();
    });
    app.useGlobalGuards(new RolesGuard(app.get(Reflector)));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await client?.end({ timeout: 5 });
    await container?.stop();
  });

  it('reviews and imports exactly once while preserving the current balance', async () => {
    const before = await request(app.getHttpServer())
      .get('/statement-import/revision')
      .expect(200);
    expect(before.body.data).toEqual({
      workspaceId: 'ws-http',
      revision: null,
    });
    expect(before.headers['cache-control']).toContain('no-store');
    const preview = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/preview`)
      .attach('file', file, 'statement.ofx')
      .expect(200);
    const payload = {
      reviewToken: preview.body.data.reviewToken,
      balanceMode: 'preserve_current',
      groups: [{ rows: [1] }],
      skippedRows: [],
    };
    const first = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', file, 'statement.ofx')
      .expect(200);
    expect(first.body.data).toMatchObject({
      replayed: false,
      cacheStatus: 'clean',
    });
    const after = await request(app.getHttpServer())
      .get('/statement-import/revision')
      .expect(200);
    expect(after.body.data).toEqual({
      workspaceId: 'ws-http',
      revision: first.body.data.batchId,
    });
    const retry = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', file, 'statement.ofx')
      .expect(200);
    expect(retry.body.data).toMatchObject({
      batchId: first.body.data.batchId,
      replayed: true,
      cacheStatus: 'clean',
      importedCount: 1,
      linkedCount: 0,
    });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT balance FROM accounts WHERE id = ${accountId}) AS balance, (SELECT count(*)::int FROM statement_import_batches WHERE cache_invalidated_at IS NULL) AS pending`;
    expect(state.transactions).toBe(1);
    expect(Number(state.balance)).toBe(10000);
    expect(state.pending).toBe(0);
  });

  it('links an existing completed movement through the HTTP contract without changing balance', async () => {
    const categoryId = 'bb544ad9-2ff1-4c90-b321-100000000002';
    const transactionId = 'bb544ad9-2ff1-4c90-b321-100000000003';
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES (${categoryId}, 'ws-http', 'Test', 'EXPENSE')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, amount, date, type, status) VALUES (${transactionId}, 'ws-http', ${accountId}, ${categoryId}, 'Existing', 2100, '2026-11-30T03:00:00Z', 'EXPENSE', 'COMPLETED')`;
    const secondFile = Buffer.from(
      file.toString().replace('-10.00', '-21.00').replace('id-1', 'id-2'),
    );
    const preview = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/preview`)
      .attach('file', secondFile, 'statement.ofx')
      .expect(200);
    expect(preview.body.data.rows[0].match.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: transactionId, status: 'COMPLETED' }),
      ]),
    );
    const response = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field(
        'request',
        JSON.stringify({
          reviewToken: preview.body.data.reviewToken,
          balanceMode: 'apply',
          groups: [],
          skippedRows: [],
          linkedRows: [{ row: 1, transactionId }],
        }),
      )
      .attach('file', secondFile, 'statement.ofx')
      .expect(200);
    expect(response.body.data.replayed).toBe(false);
    const retry = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field(
        'request',
        JSON.stringify({
          reviewToken: preview.body.data.reviewToken,
          balanceMode: 'apply',
          groups: [],
          skippedRows: [],
          linkedRows: [{ row: 1, transactionId }],
        }),
      )
      .attach('file', secondFile, 'statement.ofx')
      .expect(200);
    expect(retry.body.data).toMatchObject({
      replayed: true,
      importedCount: 0,
      linkedCount: 1,
    });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions WHERE id = ${transactionId}) AS existing, (SELECT balance FROM accounts WHERE id = ${accountId}) AS balance, (SELECT count(*)::int FROM statement_import_rows WHERE transaction_id = ${transactionId}) AS linked`;
    expect(state.existing).toBe(1);
    expect(state.linked).toBe(1);
    expect(Number(state.balance)).toBe(10000);
  });

  it('imports a separately confirmed movement with the same date and amount', async () => {
    const firstPreview = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/preview`)
      .attach('file', file, 'statement.ofx')
      .expect(200);
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field(
        'request',
        JSON.stringify({
          reviewToken: firstPreview.body.data.reviewToken,
          balanceMode: 'preserve_current',
          groups: [{ rows: [1] }],
          skippedRows: [],
        }),
      )
      .attach('file', file, 'statement.ofx')
      .expect(200);
    const other = Buffer.from(
      file.toString().replace('id-1', 'id-2').replace('Example', 'Other'),
    );
    const preview = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/preview`)
      .attach('file', other, 'statement.ofx')
      .expect(200);
    expect(preview.body.data.rows[0].match.classification).toBe('ambiguous');
    const payload = {
      reviewToken: preview.body.data.reviewToken,
      balanceMode: 'preserve_current',
      groups: [{ rows: [1], confirmedDistinct: true }],
      skippedRows: [],
    };
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', other, 'statement.ofx')
      .expect(200);
    const [state] =
      await client`SELECT count(*)::int AS total FROM transactions WHERE account_id = ${accountId} AND title IN ('Example', 'Other') AND amount = 1000`;
    expect(state.total).toBe(2);
  });

  it('persists a verified history category from the preview over HTTP', async () => {
    const categoryId = 'bb544ad9-2ff1-4c90-b321-100000000004';
    await client`INSERT INTO categories (id, workspace_id, name, type) VALUES (${categoryId}, 'ws-http', 'Food', 'EXPENSE')`;
    await client`INSERT INTO transactions (id, workspace_id, account_id, category_id, title, merchant_key, amount, date, type, status) VALUES ('history-http', 'ws-http', ${accountId}, ${categoryId}, 'Cozy Shop', 'COZY SHOP', 500, '2026-10-01', 'EXPENSE', 'COMPLETED')`;
    const statement = Buffer.from(
      file
        .toString()
        .replace('-10.00', '-34.56')
        .replace('Example', 'Cozy Shop')
        .replace('id-1', 'history-file'),
    );
    const preview = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/preview`)
      .attach('file', statement, 'statement.ofx')
      .expect(200);
    expect(preview.body.data.rows[0].suggestedCategoryId).toBe(categoryId);
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field(
        'request',
        JSON.stringify({
          reviewToken: preview.body.data.reviewToken,
          balanceMode: 'preserve_current',
          groups: [
            { rows: [1], categoryId, categorySource: 'merchant_history' },
          ],
          skippedRows: [],
        }),
      )
      .attach('file', statement, 'statement.ofx')
      .expect(200);
    const [row] =
      await client`SELECT category_source FROM statement_import_rows WHERE description = 'Cozy Shop'`;
    expect(row.category_source).toBe('merchant_history');
  });
  it('imports an explicitly chosen investment transfer through the HTTP contract', async () => {
    const investmentId = 'bb544ad9-2ff1-4c90-b321-100000000099';
    await client`INSERT INTO accounts (id, workspace_id, name, type, balance) VALUES (${investmentId}, 'ws-http', 'Reserva', 'INVESTMENT', 5000)`;
    const statement = Buffer.from(
      file
        .toString()
        .replace('-10.00', '-123.45')
        .replace('Example', 'Aplicação: reserva')
        .replace('id-1', 'investment-http'),
    );
    const preview = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/preview`)
      .attach('file', statement, 'statement.ofx')
      .expect(200);
    const result = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field(
        'request',
        JSON.stringify({
          reviewToken: preview.body.data.reviewToken,
          balanceMode: 'preserve_current',
          groups: [],
          transferGroups: [
            {
              rows: [1],
              investmentAccountId: investmentId,
              investmentBalanceMode: 'preserve_current',
              expectedInvestmentBalanceCents: 5000,
            },
          ],
          skippedRows: [],
        }),
      )
      .attach('file', statement, 'statement.ofx')
      .expect(200);
    expect(result.body.data).toMatchObject({
      replayed: false,
      importedCount: 1,
    });
    const [transfer] =
      await client`SELECT type, account_id, destination_account_id FROM transactions WHERE title = 'Aplicação: reserva'`;
    expect(transfer).toMatchObject({
      type: 'TRANSFER',
      account_id: accountId,
      destination_account_id: investmentId,
    });
  });
});
