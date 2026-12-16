import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { notificationDeliveries, users } from '@infra/databases/drizzle/schema';
import { NotificationDeliveryRepository } from '@modules/push/repositories/contracts/notification-delivery.repository';
import { PushKind } from '@modules/push/services/web-push.sender';
import { Injectable } from '@nestjs/common';
import { and, count, eq, gte, inArray, or, gt, sql } from 'drizzle-orm';

@Injectable()
export class NotificationDeliveryRepositoryImplementation implements NotificationDeliveryRepository {
  constructor(private readonly drizzle: DrizzleService) {}
  async claim(input: {
    userId: string;
    workspaceId: string;
    type: PushKind;
    periodKey: string;
  }): Promise<string | null> {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.userId))
        .for('update');
      if (!user) return null;
      const [usage] = await tx
        .select({ total: count() })
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.userId, input.userId),
            or(
              eq(notificationDeliveries.status, 'sent'),
              and(
                eq(notificationDeliveries.status, 'claimed'),
                gt(
                  notificationDeliveries.createdAt,
                  sql`now() - interval '5 minutes'`,
                ),
              ),
            ),
            gte(
              notificationDeliveries.createdAt,
              sql`now() - interval '7 days'`,
            ),
          ),
        );
      if (usage.total >= 2) return null;
      const [created] = await tx
        .insert(notificationDeliveries)
        .values(input)
        .onConflictDoNothing({
          target: [
            notificationDeliveries.userId,
            notificationDeliveries.type,
            notificationDeliveries.periodKey,
          ],
        })
        .returning({ id: notificationDeliveries.id });
      return created?.id ?? null;
    });
  }

  async countSent(userId: string, since: Date): Promise<number> {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      const [row] = await tx
        .select({ total: count() })
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.userId, userId),
            eq(notificationDeliveries.status, 'sent'),
            gte(notificationDeliveries.createdAt, since),
          ),
        );
      return row.total;
    });
  }

  async countSentMany(
    userIds: string[],
    since: Date,
  ): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();

    const rows = await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      return tx
        .select({
          userId: notificationDeliveries.userId,
          total: count(),
        })
        .from(notificationDeliveries)
        .where(
          and(
            inArray(notificationDeliveries.userId, userIds),
            eq(notificationDeliveries.status, 'sent'),
            gte(notificationDeliveries.createdAt, since),
          ),
        )
        .groupBy(notificationDeliveries.userId);
    });

    return new Map(rows.map((row) => [row.userId, row.total]));
  }
}
