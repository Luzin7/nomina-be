import { env } from '@infra/env';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { StatementCacheRepairController } from './statement-cache-repair.controller';
import { StatementCacheRepairJob } from './statement-cache-repair.job';

describe('statement cache repair HTTP', () => {
  let app: INestApplication;
  const job = { execute: jest.fn() };
  beforeAll(async () => {
    env.CRON_API_KEY = 'test-cron-key';
    const module = await Test.createTestingModule({
      controllers: [StatementCacheRepairController],
      providers: [{ provide: StatementCacheRepairJob, useValue: job }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => job.execute.mockReset());

  it('rejects missing credentials before running the job', async () => {
    await request(app.getHttpServer())
      .post('/internal/statement-import-cache-repair')
      .expect(401);
    expect(job.execute).not.toHaveBeenCalled();
  });

  it('uses a non-success status when cache repair is pending', async () => {
    job.execute.mockResolvedValue({ status: 'pending', processed: 1 });
    await request(app.getHttpServer())
      .post('/internal/statement-import-cache-repair')
      .set('x-api-key', 'test-cron-key')
      .expect(503);
  });
});
