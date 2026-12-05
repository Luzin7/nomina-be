import {
  StatementWorker,
  type StatementWorkerRequest,
} from '@modules/statement-import/workload/statement-worker';
import { StatementAdmission } from '@modules/statement-import/workload/statement-admission';
import { StatementAdmissionGuard } from '@modules/statement-import/workload/statement-admission.guard';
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
  let controller: PreviewStatementController;
  let role: UserRole = UserRole.USER;
  const service = { execute: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PreviewStatementController],
      providers: [
        StatementAdmission,
        StatementAdmissionGuard,
        {
          provide: StatementWorker,
          useValue: {
            whenIdle: () => Promise.resolve(),
            execute: (job: StatementWorkerRequest) =>
              controller.executeLocally(
                job.user,
                { accountId: job.accountId },
                { buffer: Buffer.from(job.file) },
              ),
          },
        },
        { provide: PreviewStatementService, useValue: service },
      ],
    }).compile();
    controller = moduleRef.get(PreviewStatementController);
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

  it('rejects excess work before buffering an oversized upload', async () => {
    const admission = app.get(StatementAdmission);
    const active = await admission.acquire();
    const waiting = [
      admission.acquire(),
      admission.acquire(),
      admission.acquire(),
    ];
    try {
      const result = await request(app.getHttpServer())
        .post(`/statement-import/${ACCOUNT_ID}/preview`)
        .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), 'example.ofx')
        .expect(503);
      expect(result.body.code).toBe('STATEMENT_IMPORT_BUSY');
      expect(service.execute).not.toHaveBeenCalled();
    } finally {
      active.release();
      for (const pending of waiting) {
        const lease = await pending;
        lease.release();
      }
    }
  });

  it('rejects an invalid account id', async () => {
    await request(app.getHttpServer())
      .post('/statement-import/invalid/preview')
      .attach('file', Buffer.from('example'), 'example.ofx')
      .expect(400);
    expect(service.execute).not.toHaveBeenCalled();
  });
});
