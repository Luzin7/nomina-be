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
import { CommitStatementController } from './commit-statement.controller';
import { CommitStatementService } from './commit-statement.service';

const accountId = '9b685c6f-59a7-49b4-a5c1-25535a1d7700';
const file = Buffer.from(
  '<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-10.00\n<FITID>id-1\n<MEMO>Example\n</STMTTRN></BANKTRANLIST></OFX>',
);
const payload = {
  reviewToken: 'signed-preview',
  balanceMode: 'preserve_current',
  groups: [{ rows: [1], confirmedOrdinary: true }],
  skippedRows: [],
};

describe('commit statement HTTP', () => {
  let app: INestApplication;
  let controller: CommitStatementController;
  let role = UserRole.USER;
  const service = { execute: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CommitStatementController],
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
                job.raw,
                { buffer: Buffer.from(job.file) },
              ),
          },
        },
        { provide: CommitStatementService, useValue: service },
      ],
    }).compile();
    controller = module.get(CommitStatementController);
    app = module.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        user: { workspaceId: 'ws-1', sub: 'user-1', role },
      });
      next();
    });
    app.useGlobalGuards(new RolesGuard(app.get(Reflector)));
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    role = UserRole.USER;
    service.execute
      .mockReset()
      .mockResolvedValue(
        right({ batchId: 'batch-1', replayed: false, cacheStatus: 'clean' }),
      );
  });

  it('maps compact choices and uses the authenticated identity', async () => {
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', file, 'example.ofx')
      .expect(200);
    expect(service.execute).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      actorId: 'user-1',
      accountId,
      file,
      reviewToken: 'signed-preview',
      balanceMode: 'preserve_current',
      decisions: [
        { nativeId: 'id-1', decision: 'import', confirmedOrdinary: true },
      ],
    });
  });

  it('rejects viewers before processing the statement', async () => {
    role = UserRole.VIEWER;
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', file, 'example.ofx')
      .expect(403);
    expect(service.execute).not.toHaveBeenCalled();
  });

  it('rejects duplicate choices and forged workspace fields', async () => {
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify({ ...payload, skippedRows: [1] }))
      .attach('file', file, 'example.ofx')
      .expect(422);
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify({ ...payload, workspaceId: 'other' }))
      .attach('file', file, 'example.ofx')
      .expect(400);
    expect(service.execute).not.toHaveBeenCalled();
  });

  it('rejects malformed statements and oversize request fields before committing', async () => {
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', JSON.stringify(payload))
      .attach('file', Buffer.from('invalid'), 'bad.ofx')
      .expect(422);
    await request(app.getHttpServer())
      .post(`/statement-import/${accountId}/commit`)
      .field('request', 'x'.repeat(256 * 1024 + 1))
      .attach('file', file, 'example.ofx')
      .expect(400);
    expect(service.execute).not.toHaveBeenCalled();
  });
});
