import { randomUUID } from 'node:crypto';
import { CreateShoppingCheckoutService } from '@modules/shopping/services/create-shopping-checkout.service';
import { ShoppingController } from '@modules/shopping/shopping.controller';
import { ExecutionContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { right } from '@shared/core/errors/Either';
import request from 'supertest';
import { configureApi } from './configure-api';
import { AllExceptionsFilter } from './filters/AllExceptions.filter';

const path = '/api/v1/shopping/checkouts';
const user = { sub: randomUUID(), workspaceId: randomUUID() };

const makeCheckout = () => ({
  clientCheckoutId: randomUUID(),
  monthKey: '2026-01',
  accountId: randomUUID(),
  purchasedAt: '2026-01-15',
  totalPaidCents: 500_000,
  items: Array.from({ length: 500 }, () => ({
    name: 'Produto de teste 0001',
    productId: randomUUID(),
    categoryId: randomUUID(),
    quantityMilli: 1000,
    unit: 'un',
    unitPriceCents: 1000,
    lineTotalCents: 1000,
  })),
});

describe('shopping checkout JSON body limit', () => {
  let app: NestExpressApplication;
  const execute = jest.fn().mockResolvedValue(
    right({
      id: randomUUID(),
      purchasedAt: new Date(),
      createdAt: new Date(),
      items: [],
    }),
  );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ShoppingController],
      providers: [
        { provide: CreateShoppingCheckoutService, useValue: { execute } },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest().user = user;
          return true;
        },
      })
      .useMocker(() => ({}))
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useGlobalFilters(new AllExceptionsFilter());
    configureApi(app);
    await app.init();
  });

  beforeEach(() => {
    execute.mockClear();
  });
  afterAll(() => app.close());

  it('accepts 500 valid items exceeding the default limit', async () => {
    const body = makeCheckout();
    expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(102_400);
    await request(app.getHttpServer()).post(path).send(body).expect(201);
    expect(execute).toHaveBeenCalledWith({ ...body, ...user });
  });

  it('still validates the 500 item maximum after parsing', async () => {
    const body = makeCheckout();
    body.items.push(body.items[0]);
    await request(app.getHttpServer()).post(path).send(body).expect(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects checkout JSON exceeding 512 KiB before the service', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ name: 'x'.repeat(512 * 1024) })
      .expect(413);
    expect(response.body).toMatchObject({ statusCode: 413, path });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(['/api/v1/shopping/missing/dismiss', path + '/other'])(
    'preserves the default limit on POST %s',
    async (other) => {
      await request(app.getHttpServer())
        .post(other)
        .send(makeCheckout())
        .expect(413);
    },
  );

  it('keeps the default limit for PUT on the same path', async () => {
    await request(app.getHttpServer())
      .put(path)
      .send(makeCheckout())
      .expect(413);
  });

  it('keeps invalid JSON at 400', async () => {
    await request(app.getHttpServer())
      .post(path)
      .type('json')
      .send('{"items":')
      .expect(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects unsupported JSON charsets with 415', async () => {
    await request(app.getHttpServer())
      .post(path)
      .set('Content-Type', 'application/json; charset=latin1')
      .send('{}')
      .expect(415);
    expect(execute).not.toHaveBeenCalled();
  });
});
