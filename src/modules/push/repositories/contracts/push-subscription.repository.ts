import { SubscriptionInput } from '@modules/push/features/subscriptions/push-subscription.dto';

export abstract class PushSubscriptionRepository {
  abstract upsert(userId: string, input: SubscriptionInput): Promise<void>;
  abstract remove(userId: string, endpoint: string): Promise<void>;
  abstract count(userId: string): Promise<number>;
}
