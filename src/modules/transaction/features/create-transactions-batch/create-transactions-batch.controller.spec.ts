import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CreateTransactionsBatchController } from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.controller';
import { CreateTransactionsBatchService } from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.service';
import { BatchCreationAlreadyProcessedError } from '@modules/transaction/errors/BatchCreationAlreadyProcessedError';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { IdempotencyGuard } from '@providers/auth/guards/Idempotency.guard';
import { IdempotencyReleaseInterceptor } from '@providers/auth/interceptors/IdempotencyRelease.interceptor';
import { left, right } from '@shared/core/errors/Either';
import { type Request, type RequestHandler } from 'express';
import request from 'supertest';

const attachUser: RequestHandler = (req, _res, next) => {
  (req as Request & { user: unknown }).user = {
    workspaceId: 'ws',
    sub: 'user',
  };
  next();
};
describe('batch route', () => {
  let app: INestApplication;
  const service = {
    execute: jest
      .fn()
      .mockResolvedValue(left(new BatchCreationAlreadyProcessedError())),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CreateTransactionsBatchController],
      providers: [
        { provide: CreateTransactionsBatchService, useValue: service },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(IdempotencyGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(IdempotencyReleaseInterceptor)
      .useValue({
        intercept: (_context: unknown, next: { handle: () => unknown }) =>
          next.handle(),
      })
      .compile();
    app = module.createNestApplication();
    app.use(attachUser);
    await app.init();
  });
  afterAll(async () => app.close());
  it('maps a replay to 409', async () => {
    const response = await request(app.getHttpServer())
      .post('/transaction/batch')
      .set('Idempotency-Key', 'key')
      .send({
        items: [
          {
            accountId: 'dc2a4887-3663-421d-839b-2b35be9ccfec',
            title: 'x',
            amount: 100,
            date: '2026-12-15',
            type: 'EXPENSE',
          },
        ],
      });
    expect(response.status).toBe(409);
    expect(service.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: 'user',
        workspaceId: 'ws',
        idempotencyKey: 'key',
      }),
    );
  });
  it('returns the duplicate count for a fully repeated import', async () => {
    service.execute.mockResolvedValueOnce(
      right({
        transactions: [],
        categoryResolutions: [],
        skippedDuplicatesCount: 1,
      }) as never,
    );
    const response = await request(app.getHttpServer())
      .post('/transaction/batch')
      .set('Idempotency-Key', 'another')
      .send({
        skipBalanceUpdate: true,
        items: [
          {
            accountId: 'dc2a4887-3663-421d-839b-2b35be9ccfec',
            externalId: ' A ',
            title: 'x',
            amount: 100,
            date: '2026-12-15',
            type: 'EXPENSE',
          },
        ],
      });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      data: {
        createdCount: 0,
        skippedDuplicatesCount: 1,
        transactions: [],
        categoryResolutions: [],
      },
    });
    expect(service.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        skipBalanceUpdate: true,
        items: [expect.objectContaining({ externalId: 'A' })],
      }),
    );
  });
  it('rejects invalid batches', async () => {
    const response = await request(app.getHttpServer())
      .post('/transaction/batch')
      .send({ items: [] });
    expect(response.status).toBe(400);
  });
});
