import { DEFAULT_TIMEZONE } from '@constants/timezone';
import { env } from '@infra/env';
import { PushServiceNotConfiguredError } from '@modules/push/errors/PushServiceNotConfiguredError';
import { PushPreferencesInput } from '@modules/push/features/preferences/push-preferences.dto';
import { SubscriptionInput } from '@modules/push/features/subscriptions/push-subscription.dto';
import { PushPreferenceRepository } from '@modules/push/repositories/contracts/push-preference.repository';
import { PushSubscriptionRepository } from '@modules/push/repositories/contracts/push-subscription.repository';
import { Injectable } from '@nestjs/common';

@Injectable()
export class PushService {
  constructor(
    private readonly subscriptions: PushSubscriptionRepository,
    private readonly preferences: PushPreferenceRepository,
  ) {}

  publicKey() {
    return {
      enabled: Boolean(env.VAPID_PUBLIC_KEY),
      publicKey: env.VAPID_PUBLIC_KEY ?? null,
    };
  }

  async subscribe(
    userId: string,
    workspaceId: string,
    input: SubscriptionInput,
  ) {
    if (!env.VAPID_PUBLIC_KEY) throw new PushServiceNotConfiguredError();
    await this.subscriptions.upsert(userId, input);
    await this.preferences.ensure(userId, workspaceId, input.timezone);
  }

  async remove(userId: string, endpoint: string) {
    await this.subscriptions.remove(userId, endpoint);
  }

  async getPreferences(userId: string) {
    const [preferences, subscriptionCount] = await Promise.all([
      this.preferences.find(userId),
      this.subscriptions.count(userId),
    ]);
    return {
      vapidEnabled: this.publicKey().enabled,
      subscriptionCount,
      enabled: true,
      weeklyCheckinEnabled: true,
      weeklyCheckinDay: 0,
      weeklyCheckinHour: 19,
      hiatusRescueEnabled: true,
      timezone: DEFAULT_TIMEZONE,
      ...preferences,
    };
  }

  async updatePreferences(
    userId: string,
    workspaceId: string,
    input: PushPreferencesInput,
  ) {
    await this.preferences.update(userId, workspaceId, input);
    return this.getPreferences(userId);
  }
}
