import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { RedisUnavailableError } from '@infra/cache/redis/errors/RedisUnavailableError';
import { DispatchPushNotificationsService } from '@modules/push/jobs/dispatch-push-notifications/dispatch-push-notifications.service';
import { PushDispatchRepository } from '@modules/push/repositories/contracts/push-dispatch.repository';
import { NotificationDeliveryRepository } from '@modules/push/repositories/contracts/notification-delivery.repository';
import { WebPushSender } from '@modules/push/services/web-push.sender';

jest.mock('@infra/env', () => ({
  env: {
    VAPID_PUBLIC_KEY: 'key',
    VAPID_PRIVATE_KEY: 'private',
    VAPID_SUBJECT: 'mailto:test@example.com',
  },
}));
describe('DispatchPushNotificationsService', () => {
  const repository: jest.Mocked<PushDispatchRepository> = {
    batch: jest.fn(),
    preference: jest.fn(),
    active: jest.fn(),
    activeMany: jest.fn(),
    disable: jest.fn(),
    devices: jest.fn(),
    devicesMany: jest.fn(),
    activity: jest.fn(),
    activitiesMany: jest.fn(),
    watermark: jest.fn(),
    watermarkMany: jest.fn(),
    finish: jest.fn(),
    prune: jest.fn(),
    sent: jest.fn(),
  };
  const deliveries: jest.Mocked<NotificationDeliveryRepository> = {
    claim: jest.fn(),
    countSent: jest.fn(),
    countSentMany: jest.fn(),
  };
  const sender = { send: jest.fn() } as unknown as jest.Mocked<WebPushSender>;
  const cache = {
    acquireLock: jest.fn(),
    releaseLock: jest.fn(),
  } as unknown as jest.Mocked<CacheProvider>;
  const service = new DispatchPushNotificationsService(
    repository,
    deliveries,
    sender,
    cache,
  );
  beforeEach(() => {
    jest.resetAllMocks();
    cache.acquireLock.mockResolvedValue({ key: 'job', token: 'token' });
    cache.releaseLock.mockResolvedValue(true);
    jest.useFakeTimers().setSystemTime(new Date('2026-12-13T22:30:00Z'));
    repository.batch.mockResolvedValue([
      {
        userId: 'u',
        workspaceId: 'w',
        timezone: 'America/Sao_Paulo',
        weeklyCheckinEnabled: true,
        weeklyCheckinDay: 0,
        weeklyCheckinHour: 19,
        hiatusRescueEnabled: false,
      },
    ]);
    repository.preference.mockResolvedValue({
      userId: 'u',
      workspaceId: 'w',
      timezone: 'America/Sao_Paulo',
      weeklyCheckinEnabled: true,
      weeklyCheckinDay: 0,
      weeklyCheckinHour: 19,
      hiatusRescueEnabled: false,
    });
    repository.active.mockResolvedValue(true);
    repository.activeMany.mockImplementation(
      async (pairs) =>
        new Set(pairs.map((p) => `${p.userId}:${p.workspaceId}`)),
    );
    repository.devicesMany.mockImplementation(
      async (userIds) =>
        new Map(
          userIds.map((id) => [
            id,
            [
              {
                id: 'd',
                endpoint: 'https://example.com/a',
                p256dh: 'p',
                auth: 'a',
              },
            ],
          ]),
        ),
    );
    repository.activitiesMany.mockResolvedValue(new Map());
    deliveries.countSentMany.mockResolvedValue(new Map());
    deliveries.claim.mockResolvedValue('claim');
  });
  afterEach(() => jest.useRealTimers());
  it('claims before sending and skips duplicate claims', async () => {
    expect((await service.execute()).sentCount).toBe(1);
    expect(deliveries.claim.mock.invocationCallOrder[0]).toBeLessThan(
      sender.send.mock.invocationCallOrder[0],
    );
    deliveries.claim.mockResolvedValue(null);
    await service.execute();
    expect(sender.send).toHaveBeenCalledTimes(1);
  });
  it.each([404, 410])('prunes expired device %i', async (statusCode) => {
    sender.send.mockRejectedValue({ statusCode });
    expect((await service.execute()).outcome).toBe('total-failure');
    expect(repository.prune).toHaveBeenCalledWith('d', 'u');
  });
  it('suppresses the third weekly delivery', async () => {
    deliveries.countSentMany.mockResolvedValue(new Map([['u', 2]]));
    await service.execute();
    expect(deliveries.claim).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });
  it('skips a busy lock', async () => {
    cache.acquireLock.mockResolvedValue(null);
    expect((await service.execute()).lockBusy).toBe(true);
    expect(repository.batch).not.toHaveBeenCalled();
  });
  it('falls back to the database when Redis is unavailable', async () => {
    cache.acquireLock.mockRejectedValue(
      new RedisUnavailableError('unavailable'),
    );
    expect((await service.execute()).sentCount).toBe(1);
    expect(cache.releaseLock).not.toHaveBeenCalled();
  });
  it('finishes the claim and releases the lock if pruning fails', async () => {
    sender.send.mockRejectedValue({ statusCode: 410 });
    repository.prune.mockRejectedValue(new Error('failure'));
    expect((await service.execute()).outcome).toBe('total-failure');
    expect(repository.finish).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'claim', sent: 0, failed: 1 }),
    );
    expect(cache.releaseLock).toHaveBeenCalled();
  });
  it('continues after a full page, batches page reads and rotates failed users', async () => {
    const preference = {
      userId: 'u',
      workspaceId: 'w',
      timezone: 'America/Sao_Paulo',
      weeklyCheckinEnabled: true,
      weeklyCheckinDay: 0,
      weeklyCheckinHour: 19,
      hiatusRescueEnabled: false,
    };
    repository.batch
      .mockResolvedValueOnce(
        Array.from({ length: 25 }, (_, i) => ({
          ...preference,
          userId: `u${i}`,
        })),
      )
      .mockResolvedValueOnce([]);
    repository.active.mockRejectedValueOnce(new Error('database'));
    const result = await service.execute();
    expect(repository.batch).toHaveBeenCalledTimes(2);
    expect(repository.activeMany).toHaveBeenCalledTimes(1);
    expect(repository.activitiesMany).toHaveBeenCalledTimes(1);
    expect(deliveries.countSentMany).toHaveBeenCalledTimes(1);
    expect(repository.devicesMany).toHaveBeenCalledTimes(1);
    expect(repository.preference).not.toHaveBeenCalled();
    expect(repository.watermarkMany).toHaveBeenCalledTimes(1);
    expect(repository.watermarkMany).toHaveBeenCalledWith(
      expect.arrayContaining(['u0', 'u24']),
      expect.any(Date),
    );
    expect(result.evaluatedCount).toBe(25);
  });
  it('keeps the user pending when the budget expires during processing', async () => {
    repository.activitiesMany.mockImplementation(async () => {
      jest.advanceTimersByTime(17000);
      return new Map();
    });
    const result = await service.execute();
    expect(result.evaluatedCount).toBe(0);
    expect(result.remainingCount).toBe(1);
    expect(repository.watermarkMany).not.toHaveBeenCalled();
    expect(deliveries.claim).not.toHaveBeenCalled();
  });
  it('stops when a full page repeats after watermark failures', async () => {
    const row = (await repository.batch())[0];
    repository.batch.mockResolvedValue(
      Array.from({ length: 25 }, (_, i) => ({ ...row, userId: `id${i}` })),
    );
    repository.watermarkMany.mockRejectedValue(new Error('database'));
    const result = await service.execute();
    expect(repository.batch).toHaveBeenCalledTimes(3);
    expect(result.evaluatedCount).toBe(25);
    expect(repository.watermarkMany).toHaveBeenCalledTimes(1);
    expect(repository.watermarkMany).toHaveBeenCalledWith(
      expect.arrayContaining(['id0', 'id24']),
      expect.any(Date),
    );
  });
});
