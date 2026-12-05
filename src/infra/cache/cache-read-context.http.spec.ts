import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CacheReadContext } from './cache-read-context';
import { CacheReadContextInterceptor } from './cache-read-context.interceptor';

const check = jest.fn(async () => true);

@Controller('test-cache-context')
class TestCacheContextController {
  constructor(private readonly context: CacheReadContext) {}

  @Get()
  async handle() {
    return Promise.all([
      this.context.deduplicate('workspace', check),
      this.context.deduplicate('workspace', check),
      this.context.deduplicate('workspace', check),
    ]);
  }
}

describe('cache read context over HTTP', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TestCacheContextController],
      providers: [CacheReadContext],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalInterceptors(
      new CacheReadContextInterceptor(app.get(CacheReadContext)),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('deduplicates within a request without sharing checks across requests', async () => {
    check.mockClear();
    const responses = await Promise.all([
      request(app.getHttpServer()).get('/test-cache-context').expect(200),
      request(app.getHttpServer()).get('/test-cache-context').expect(200),
    ]);
    expect(responses[0].body).toEqual([true, true, true]);
    expect(responses[1].body).toEqual([true, true, true]);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
