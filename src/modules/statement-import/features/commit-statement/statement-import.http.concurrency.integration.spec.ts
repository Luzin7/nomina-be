import { UserRole } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { DrizzleStatementCommitRepository } from '@infra/databases/drizzle/repositories/statement-commit.repository';
import { DrizzleStatementCacheInvalidationRepository } from '@infra/databases/drizzle/repositories/statement-cache-invalidation.repository';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { makeCheckingAccount } from '@modules/account/test-helpers/mock-factories';
import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { PreviewStatementController } from '@modules/statement-import/features/preview-statement/preview-statement.controller';
import { PreviewStatementService } from '@modules/statement-import/features/preview-statement/preview-statement.service';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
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

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));
jest.setTimeout(180_000);
const accountId = '9b685c6f-59a7-49b4-a5c1-25535a1d7700';
const file = Buffer.from(
  '<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>id-1\n<MEMO>Example\n</STMTTRN></BANKTRANLIST></OFX>',
);

describe('statement preview and confirmation HTTP with PostgreSQL', () => {
  let app: INestApplication;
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
      controllers: [PreviewStatementController, CommitStatementController],
      providers: [
        PreviewStatementService,
        CommitStatementService,
        StatementPreviewTokenService,
        StatementCacheInvalidationService,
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
          provide: StatementCommitRepository,
          useClass: DrizzleStatementCommitRepository,
        },
        {
          provide: StatementCacheInvalidationRepository,
          useClass: DrizzleStatementCacheInvalidationRepository,
        },
      ],
    }).compile();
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
    const retry = await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', file, 'statement.ofx')
      .expect(200);
    expect(retry.body.data).toMatchObject({
      batchId: first.body.data.batchId,
      replayed: true,
      cacheStatus: 'clean',
    });
    const [state] =
      await client`SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT balance FROM accounts WHERE id = ${accountId}) AS balance, (SELECT count(*)::int FROM statement_import_batches WHERE cache_invalidated_at IS NULL) AS pending`;
    expect(state.transactions).toBe(1);
    expect(Number(state.balance)).toBe(10000);
    expect(state.pending).toBe(0);
  });
});
