import 'reflect-metadata';
import { UserRole } from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { buildSentryOptions } from '@infra/observability/sentry-options';
import * as Sentry from '@sentry/nestjs';
import { StatementWorkerModule } from './statement-worker.module';
import { CommitStatementController } from '@modules/statement-import/features/commit-statement/commit-statement.controller';
import { PreviewStatementController } from '@modules/statement-import/features/preview-statement/preview-statement.controller';
import { type StatementCommitResult } from '@modules/statement-import/repositories/statement-commit.repository';
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import { parentPort, workerData } from 'node:worker_threads';
import { StatementCapacityExceededException } from './statement-admission';
import { type StatementWorkerRequest } from './statement-worker';

class InvalidStatementWorkerContextError extends Error {}

type WorkerRequest = StatementWorkerRequest & { id: number };

async function start(): Promise<void> {
  if (!parentPort || workerData?.nominaStatementWorker !== true)
    throw new InvalidStatementWorkerContextError();
  const port = parentPort;
  Sentry.init(buildSentryOptions(process.env));
  const app = await NestFactory.createApplicationContext(
    StatementWorkerModule,
    {
      logger: ['error'],
      abortOnError: false,
    },
  );
  const database = app.get(DrizzleService);
  const preview = app.get(PreviewStatementController);
  const commit = app.get(CommitStatementController);
  port.on('message', async (request: WorkerRequest) => {
    try {
      const result = await database.db.transaction(async (guard) => {
        await guard.execute(
          sql`SET LOCAL idle_in_transaction_session_timeout = '25s'`,
        );
        const [admission] = await guard.execute<{ acquired: boolean }>(
          sql`SELECT pg_try_advisory_xact_lock(hashtext('nomina:statement-import'), hashtext('global')) AS acquired`,
        );
        if (!admission.acquired) throw new StatementCapacityExceededException();
        const [membership] = await guard
          .select({ role: schema.workspaceUsers.role })
          .from(schema.workspaceUsers)
          .where(
            and(
              eq(schema.workspaceUsers.workspaceId, request.user.workspaceId),
              eq(schema.workspaceUsers.userId, request.user.sub),
            ),
          )
          .for('share');
        if (
          !membership ||
          ![UserRole.OWNER, UserRole.ADMIN, UserRole.USER].includes(
            membership.role as UserRole,
          )
        )
          throw new UnauthorizedException();
        const file = { buffer: Buffer.from(request.file) };
        const params = { accountId: request.accountId };
        return database.runWithin<unknown>(guard, () =>
          request.action === 'preview'
            ? preview.executeLocally(request.user, params, file)
            : commit.persistLocally(request.user, params, request.raw, file),
        );
      });
      const data =
        request.action === 'commit'
          ? await commit.completeLocally(
              request.user.workspaceId,
              (result as { data: StatementCommitResult }).data,
            )
          : result;
      port.postMessage({ id: request.id, data });
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      const body =
        error instanceof HttpException
          ? error.getResponse()
          : { message: 'Não foi possível processar o extrato.' };
      port.postMessage({
        id: request.id,
        status,
        body,
        ...(error instanceof HttpException ? {} : { failure: 'unexpected' }),
      });
    }
  });
  port.postMessage({ kind: 'ready' });
}

start().catch(() => process.exit(1));
