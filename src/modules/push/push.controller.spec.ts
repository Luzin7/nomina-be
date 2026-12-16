import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PushController } from '@modules/push/push.controller';
import { PushService } from '@modules/push/push.service';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type Request } from 'express';
import request from 'supertest';

describe('push routes', () => {
  let app: INestApplication;
  const service = {
    publicKey: jest.fn().mockReturnValue({ enabled: false, publicKey: null }),
    subscribe: jest.fn(),
    remove: jest.fn(),
    getPreferences: jest.fn().mockResolvedValue({ enabled: true }),
    updatePreferences: jest.fn(),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PushController],
      providers: [{ provide: PushService, useValue: service }],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use(
      (
        req: Request & { user: { sub: string; workspaceId: string } },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = { sub: 'user', workspaceId: 'ws' };
        next();
      },
    );
    await app.init();
  });
  afterAll(async () => app.close());
  it('returns the public-key state', async () => {
    const result = await request(app.getHttpServer()).get('/push/public-key');
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ data: { enabled: false, publicKey: null } });
  });
  it('rejects preference hours outside the permitted window', async () => {
    const result = await request(app.getHttpServer())
      .patch('/push/preferences')
      .send({ weeklyCheckinHour: 21 });
    expect(result.status).toBe(400);
  });
  it('removes only for the authenticated user', async () => {
    const endpoint = 'https://fcm.googleapis.com/token';
    const result = await request(app.getHttpServer())
      .delete('/push/subscriptions')
      .send({ endpoint });
    expect(result.status).toBe(204);
    expect(service.remove).toHaveBeenCalledWith('user', endpoint);
  });
});
