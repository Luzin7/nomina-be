import { ListFrequentTransactionsController } from '@modules/transaction/features/list-frequent-transactions/list-frequent-transactions.controller';
import { ListFrequentTransactionsService } from '@modules/transaction/features/list-frequent-transactions/list-frequent-transactions.service';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { type Request } from 'express';
import request from 'supertest';

describe('frequent transactions route', () => {
  let app: INestApplication;
  const service = { execute: jest.fn().mockResolvedValue([]) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ListFrequentTransactionsController],
      providers: [
        { provide: ListFrequentTransactionsService, useValue: service },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use(
      (
        req: Request & { user: { workspaceId: string } },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = { workspaceId: 'ws' };
        next();
      },
    );
    await app.init();
  });
  afterAll(async () => app.close());
  it('returns data scoped to the authenticated workspace', async () => {
    const response = await request(app.getHttpServer()).get(
      '/transaction/frequent',
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [] });
    expect(service.execute).toHaveBeenCalledWith('ws');
  });
});
