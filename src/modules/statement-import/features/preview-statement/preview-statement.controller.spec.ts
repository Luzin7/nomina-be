import { BadRequestException } from '@nestjs/common';
import { right } from '@shared/core/errors/Either';
import { PreviewStatementController } from './preview-statement.controller';
import { PreviewStatementService } from './preview-statement.service';
import { StatementWorker } from '@modules/statement-import/workload/statement-worker';

describe('preview statement controller', () => {
  const service = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<PreviewStatementService>;
  const worker = {
    execute: jest.fn((request) =>
      controller.executeLocally(
        request.user,
        { accountId: request.accountId },
        { buffer: Buffer.from(request.file) },
      ),
    ),
  } as unknown as StatementWorker;
  const controller = new PreviewStatementController(service, worker);
  const user = { workspaceId: 'workspace-1', sub: 'user-1' } as never;
  const params = { accountId: 'account-1' };

  beforeEach(() => {
    service.execute.mockReset();
  });

  it('passes the authenticated workspace and file to the service', async () => {
    const file = { buffer: Buffer.from('example') };
    service.execute.mockResolvedValue(
      right({
        bank: 'inter',
        accountIdentityVerified: false,
        reviewFingerprint: 'a'.repeat(64),
        reviewToken: 'signed-preview',
        rows: [],
      }),
    );
    const response = await controller.handle(user, params, file);
    expect(service.execute).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      actorId: 'user-1',
      accountId: 'account-1',
      file: file.buffer,
    });
    expect(response.data.bank).toBe('inter');
  });

  it('rejects a missing file', async () => {
    await expect(
      controller.handle(user, params, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.execute).not.toHaveBeenCalled();
  });
});
