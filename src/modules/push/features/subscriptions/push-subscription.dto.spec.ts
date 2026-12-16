import { subscriptionSchema } from '@modules/push/features/subscriptions/push-subscription.dto';
import { pushPreferencesSchema } from '@modules/push/features/preferences/push-preferences.dto';

describe('push input validation', () => {
  const input = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'abc', auth: 'def' },
    timezone: 'America/Sao_Paulo',
  };
  it('accepts valid subscription', () =>
    expect(subscriptionSchema.safeParse(input).success).toBe(true));
  it.each([
    'http://example.com',
    'https://example.com:8443/a',
    'https://localhost/a',
    'https://127.0.0.1/a',
    'https://[::1]/a',
  ])('rejects endpoint %s', (endpoint) =>
    expect(subscriptionSchema.safeParse({ ...input, endpoint }).success).toBe(
      false,
    ),
  );
  it('defaults the timezone', () => {
    const withoutTimezone = { endpoint: input.endpoint, keys: input.keys };
    expect(subscriptionSchema.parse(withoutTimezone).timezone).toBe(
      'America/Sao_Paulo',
    );
  });
  it('rejects invalid timezones and quiet hours', () => {
    expect(
      subscriptionSchema.safeParse({ ...input, timezone: 'Invalid/Zone' })
        .success,
    ).toBe(false);
    expect(
      pushPreferencesSchema.safeParse({ weeklyCheckinHour: 21 }).success,
    ).toBe(false);
    expect(
      pushPreferencesSchema.safeParse({ weeklyCheckinHour: 7 }).success,
    ).toBe(false);
    expect(
      pushPreferencesSchema.safeParse({ weeklyCheckinDay: 7 }).success,
    ).toBe(false);
  });
});
