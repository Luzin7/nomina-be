import { env } from '@infra/env';
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { StatementCacheRepairJob } from './statement-cache-repair.job';
import { StatementCacheRepairController } from './statement-cache-repair.controller';

describe('statement cache repair controller', () => {
  const job = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<StatementCacheRepairJob>;
  const controller = new StatementCacheRepairController(job);

  beforeEach(() => {
    jest.resetAllMocks();
    env.CRON_API_KEY = 'test-cron-key';
  });

  it('rejects a missing or incorrect key before running', async () => {
    await expect(controller.handle('wrong')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(job.execute).not.toHaveBeenCalled();
  });

  it('returns success when the backlog is clear', async () => {
    job.execute.mockResolvedValue({ status: 'clean', processed: 2 });
    expect(await controller.handle('test-cron-key')).toEqual({
      status: 'clean',
      processed: 2,
    });
  });

  it('fails the scheduled run when repairs remain pending', async () => {
    job.execute.mockResolvedValue({ status: 'pending', processed: 1 });
    await expect(controller.handle('test-cron-key')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
