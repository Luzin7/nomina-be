import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SuggestCategoriesController } from '@modules/transaction/features/suggest-categories/suggest-categories.controller';
import { ResolveCategorySuggestionService } from '@modules/transaction/services/resolve-category-suggestion.service';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { right } from '@shared/core/errors/Either';
import { type Request } from 'express';
import request from 'supertest';

describe('suggest categories route', () => {
  let app: INestApplication;
  const service = {
    execute: jest
      .fn()
      .mockResolvedValue(
        right([
          { categoryId: 'cat', confidence: 'fallback', source: 'fallback' },
        ]),
      ),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [SuggestCategoriesController],
      providers: [
        { provide: ResolveCategorySuggestionService, useValue: service },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use(
      (
        req: Request & { user: { workspaceId: string; sub: string } },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = { workspaceId: 'ws', sub: 'user' };
        next();
      },
    );
    await app.init();
  });
  afterAll(async () => app.close());
  it('returns indexed suggestions', async () => {
    const result = await request(app.getHttpServer())
      .post('/transaction/suggest-categories')
      .send({ items: [{ title: 'Cafe', type: 'EXPENSE' }] });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      data: [
        {
          index: 0,
          categoryId: 'cat',
          confidence: 'fallback',
          source: 'fallback',
        },
      ],
    });
  });
  it('rejects empty lists', async () => {
    const result = await request(app.getHttpServer())
      .post('/transaction/suggest-categories')
      .send({ items: [] });
    expect(result.status).toBe(400);
  });
});
