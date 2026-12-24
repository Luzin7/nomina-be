import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { json, Request, Response } from 'express';
import request from 'supertest';
import { configureApi } from './configure-api';

describe('configureApi', () => {
  it('parses checkout JSON once before the global parser and leaves sibling routes to it', async () => {
    const moduleRef = await Test.createTestingModule({}).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    const verify = jest.fn();
    configureApi(app);
    app.use(json({ verify }));
    app.use((req: Request, res: Response) => res.json(req.body));
    await app.init();

    try {
      const server = request(app.getHttpServer());
      await server
        .post('/api/v1/shopping/checkouts')
        .send({ items: [] })
        .expect(200, { items: [] });
      expect(verify).not.toHaveBeenCalled();
      await server
        .post('/api/v1/shopping/missing/dismiss')
        .send({})
        .expect(200, {});
      expect(verify).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
