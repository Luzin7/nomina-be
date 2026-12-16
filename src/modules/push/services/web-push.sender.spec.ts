import { WebPushSender } from '@modules/push/services/web-push.sender';
import { PushDnsGuard } from '@modules/push/services/push-dns.guard';
import * as webPush from 'web-push';

jest.mock('@infra/env', () => ({
  env: {
    VAPID_PUBLIC_KEY: 'public',
    VAPID_PRIVATE_KEY: 'private',
    VAPID_SUBJECT: 'mailto:test@example.com',
  },
}));
jest.mock('web-push', () => ({ sendNotification: jest.fn() }));

describe('WebPushSender', () => {
  const guard = { resolve: jest.fn() } as unknown as jest.Mocked<PushDnsGuard>;
  const sender = new WebPushSender(guard);
  const subscription = {
    endpoint: 'https://push.example/test',
    keys: { p256dh: 'key', auth: 'auth' },
  };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    guard.resolve.mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
  });
  afterEach(() => jest.useRealTimers());
  it('sends a generic weekly payload with a pinned agent', async () => {
    await sender.send(subscription, 'weekly_checkin');
    expect(guard.resolve).toHaveBeenCalledWith(subscription.endpoint);
    expect(webPush.sendNotification).toHaveBeenCalledWith(
      subscription,
      expect.stringContaining('weekly_checkin'),
      expect.objectContaining({
        TTL: 43200,
        urgency: 'high',
        timeout: 8000,
        agent: expect.anything(),
      }),
    );
    const payload = JSON.parse(
      jest.mocked(webPush.sendNotification).mock.calls[0][1] as string,
    );
    expect(Object.keys(payload).sort()).toEqual([
      'body',
      'tag',
      'title',
      'type',
      'url',
    ]);
  });
  it('times out stalled DNS before any network send', async () => {
    guard.resolve.mockReturnValue(new Promise(() => undefined));
    const result = sender.send(subscription, 'weekly_checkin');
    const assertion = expect(result).rejects.toThrow('Tempo de envio');
    await jest.advanceTimersByTimeAsync(8000);
    await assertion;
    expect(webPush.sendNotification).not.toHaveBeenCalled();
  });
  it('does not send when DNS verification fails', async () => {
    guard.resolve.mockRejectedValue(new Error('unsafe'));
    await expect(sender.send(subscription, 'hiatus_rescue')).rejects.toThrow(
      'unsafe',
    );
    expect(webPush.sendNotification).not.toHaveBeenCalled();
  });
});
