import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { pushSubscriptions, users } from '@infra/databases/drizzle/schema';
import { SubscriptionInput } from '@modules/push/features/subscriptions/push-subscription.dto';
import { PushSubscriptionRepository } from '@modules/push/repositories/contracts/push-subscription.repository';
import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray } from 'drizzle-orm';

@Injectable()
export class PushSubscriptionRepositoryImplementation implements PushSubscriptionRepository {
  constructor(private readonly drizzle: DrizzleService) {}
  async upsert(userId: string, input: SubscriptionInput): Promise<void> {
    await this.drizzle.db.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      await tx
        .insert(pushSubscriptions)
        .values({
          userId,
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            userId,
            p256dh: input.keys.p256dh,
            auth: input.keys.auth,
            updatedAt: new Date(),
          },
        });
      const devices = await tx
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId))
        .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id));
      const excess = devices.length - 5;
      if (excess <= 0) return;
      await tx.delete(pushSubscriptions).where(
        and(
          eq(pushSubscriptions.userId, userId),
          inArray(
            pushSubscriptions.id,
            devices.slice(0, excess).map((device) => device.id),
          ),
        ),
      );
    });
  }

  async remove(userId: string, endpoint: string): Promise<void> {
    await this.drizzle.db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, userId),
          eq(pushSubscriptions.endpoint, endpoint),
        ),
      );
  }

  async count(userId: string): Promise<number> {
    const [result] = await this.drizzle.db
      .select({ count: count() })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
    return result.count;
  }
}
