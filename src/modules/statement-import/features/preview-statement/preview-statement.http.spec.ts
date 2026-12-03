import { UserRole } from '@constants/enums';
import { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { right } from '@shared/core/errors/Either';
import { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { PreviewStatementController } from './preview-statement.controller';
import { PreviewStatementService } from './preview-statement.service';

const ACCOUNT_ID = '9b685c6f-59a7-49b4-a5c1-25535a1d7700';
const PREVIEW = {
  bank: 'inter' as const,
  accountIdentityVerified: false as const,
  rows: [],
};

describe('preview statement HTTP', () => {
  let app: INestApplication;
  let role: UserRole = UserRole.USER;
  const service = { execute: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PreviewStatementController],
      providers: [{ provide: PreviewStatementService, useValue: service }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        user: { workspaceId: 'ws-1', sub: 'user-1', role },
      });
      next();
    });
    app.useGlobalGuards(new RolesGuard(app.get(Reflector)));
    await app.init();
  });

  beforeEach(() => {
    role = UserRole.USER;
    service.execute.mockReset().mockResolvedValue(right(PREVIEW));
  });

  afterAll(async () => app.close());

  it('accepts one multipart file for an authorized role', async () => {
    await request(app.getHttpServer())
      .post(`/statement-import/${ACCOUNT_ID}/preview`)
      .attach('file', Buffer.from('example'), 'example.ofx')
      .expect(200);
    expect(service.execute).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      actorId: 'user-1',
      accountId: ACCOUNT_ID,
      file: Buffer.from('example'),
    });
  });

  it('rejects viewers before processing the file', async () => {
    role = UserRole.VIEWER;
    await request(app.getHttpServer())
      .post(`/statement-import/${ACCOUNT_ID}/preview`)
      .attach('file', Buffer.from('example'), 'example.ofx')
      .expect(403);
    expect(service.execute).not.toHaveBeenCalled();
  });

  it('rejects oversized uploads before calling the service', async () => {
    await request(app.getHttpServer())
      .post(`/statement-import/${ACCOUNT_ID}/preview`)
      .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), 'example.ofx')
      .expect(413);
    expect(service.execute).not.toHaveBeenCalled();
  });

  it('rejects an invalid account id', async () => {
    await request(app.getHttpServer())
      .post('/statement-import/invalid/preview')
      .attach('file', Buffer.from('example'), 'example.ofx')
      .expect(400);
    expect(service.execute).not.toHaveBeenCalled();
  });
});
