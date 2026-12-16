import { PushService } from '@modules/push/push.service';
import { PushPreferenceRepository } from '@modules/push/repositories/contracts/push-preference.repository';
import { PushSubscriptionRepository } from '@modules/push/repositories/contracts/push-subscription.repository';

describe('PushService', () => {
  const subscriptions: jest.Mocked<PushSubscriptionRepository> = {
    upsert: jest.fn(),
    remove: jest.fn(),
    count: jest.fn(),
  };
  const preferences: jest.Mocked<PushPreferenceRepository> = {
    find: jest.fn(),
    ensure: jest.fn(),
    update: jest.fn(),
  };
  const service = new PushService(subscriptions, preferences);
  beforeEach(() => jest.resetAllMocks());
  it('returns defaults and subscription count', async () => {
    subscriptions.count.mockResolvedValue(2);
    preferences.find.mockResolvedValue(null);
    expect(await service.getPreferences('user')).toMatchObject({
      subscriptionCount: 2,
      weeklyCheckinDay: 0,
      weeklyCheckinHour: 19,
    });
  });
  it('scopes removal to the user', async () => {
    await service.remove('user', 'https://example.com');
    expect(subscriptions.remove).toHaveBeenCalledWith(
      'user',
      'https://example.com',
    );
  });
  it('updates preferences in the active workspace', async () => {
    subscriptions.count.mockResolvedValue(0);
    preferences.find.mockResolvedValue({ weeklyCheckinDay: 3 });
    await service.updatePreferences('user', 'ws', { weeklyCheckinDay: 3 });
    expect(preferences.update).toHaveBeenCalledWith('user', 'ws', {
      weeklyCheckinDay: 3,
    });
  });
});
