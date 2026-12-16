import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import {
  notificationDeliveries,
  pushPreferences,
  pushSubscriptions,
  transactions,
  workspaceUsers,
} from '@infra/databases/drizzle/schema';
import {
  DispatchDevice,
  DispatchMemberPair,
  PushDispatchRepository,
} from '@modules/push/repositories/contracts/push-dispatch.repository';
import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, max, or, sql } from 'drizzle-orm';

@Injectable()
export class PushDispatchRepositoryImplementation implements PushDispatchRepository {
  constructor(private readonly drizzle: DrizzleService) {}
  async batch(before?: Date) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      return tx
        .select({
          userId: pushPreferences.userId,
          workspaceId: pushPreferences.workspaceId,
          timezone: pushPreferences.timezone,
          weeklyCheckinEnabled: pushPreferences.weeklyCheckinEnabled,
          weeklyCheckinDay: pushPreferences.weeklyCheckinDay,
          weeklyCheckinHour: pushPreferences.weeklyCheckinHour,
          hiatusRescueEnabled: pushPreferences.hiatusRescueEnabled,
        })
        .from(pushPreferences)
        .where(
          and(
            eq(pushPreferences.enabled, true),
            before
              ? or(
                  isNull(pushPreferences.lastEvaluatedAt),
                  lt(pushPreferences.lastEvaluatedAt, before),
                )
              : undefined,
          ),
        )
        .orderBy(
          sql`${pushPreferences.lastEvaluatedAt} asc nulls first`,
          pushPreferences.userId,
        )
        .limit(25);
    });
  }

  async preference(userId: string, workspaceId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      const [row] = await tx
        .select({
          userId: pushPreferences.userId,
          workspaceId: pushPreferences.workspaceId,
          timezone: pushPreferences.timezone,
          weeklyCheckinEnabled: pushPreferences.weeklyCheckinEnabled,
          weeklyCheckinDay: pushPreferences.weeklyCheckinDay,
          weeklyCheckinHour: pushPreferences.weeklyCheckinHour,
          hiatusRescueEnabled: pushPreferences.hiatusRescueEnabled,
        })
        .from(pushPreferences)
        .where(
          and(
            eq(pushPreferences.userId, userId),
            eq(pushPreferences.workspaceId, workspaceId),
            eq(pushPreferences.enabled, true),
          ),
        )
        .limit(1);
      return row ?? null;
    });
  }

  async active(userId: string, workspaceId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      const rows = await tx
        .select({ id: workspaceUsers.id })
        .from(workspaceUsers)
        .innerJoin(
          pushPreferences,
          and(
            eq(pushPreferences.userId, workspaceUsers.userId),
            eq(pushPreferences.workspaceId, workspaceUsers.workspaceId),
            eq(pushPreferences.enabled, true),
          ),
        )
        .where(
          and(
            eq(workspaceUsers.userId, userId),
            eq(workspaceUsers.workspaceId, workspaceId),
          ),
        )
        .limit(1);
      return rows.length > 0;
    });
  }

  async activeMany(pairs: DispatchMemberPair[]): Promise<Set<string>> {
    if (pairs.length === 0) return new Set();
    const userIds = [...new Set(pairs.map((pair) => pair.userId))];
    const requested = new Set(
      pairs.map((pair) => `${pair.userId}:${pair.workspaceId}`),
    );

    const rows = await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      return tx
        .select({
          userId: workspaceUsers.userId,
          workspaceId: workspaceUsers.workspaceId,
        })
        .from(workspaceUsers)
        .innerJoin(
          pushPreferences,
          and(
            eq(pushPreferences.userId, workspaceUsers.userId),
            eq(pushPreferences.workspaceId, workspaceUsers.workspaceId),
            eq(pushPreferences.enabled, true),
          ),
        )
        .where(inArray(workspaceUsers.userId, userIds));
    });

    const activeSet = new Set<string>();
    for (const row of rows) {
      const key = `${row.userId}:${row.workspaceId}`;
      if (requested.has(key)) activeSet.add(key);
    }
    return activeSet;
  }

  async disable(userId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      await tx
        .update(pushPreferences)
        .set({ enabled: false })
        .where(eq(pushPreferences.userId, userId));
    });
  }

  async devices(userId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      return tx
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
        })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId));
    });
  }

  async devicesMany(userIds: string[]): Promise<Map<string, DispatchDevice[]>> {
    if (userIds.length === 0) return new Map();

    const rows = await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      return tx
        .select({
          userId: pushSubscriptions.userId,
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
        })
        .from(pushSubscriptions)
        .where(inArray(pushSubscriptions.userId, userIds));
    });

    const grouped = new Map<string, DispatchDevice[]>();
    for (const row of rows) {
      const existing = grouped.get(row.userId) ?? [];
      existing.push({
        id: row.id,
        endpoint: row.endpoint,
        p256dh: row.p256dh,
        auth: row.auth,
      });
      grouped.set(row.userId, existing);
    }
    return grouped;
  }

  async activity(workspaceId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      const [row] = await tx
        .select({ createdAt: transactions.createdAt })
        .from(transactions)
        .where(eq(transactions.workspaceId, workspaceId))
        .orderBy(desc(transactions.createdAt))
        .limit(1);
      return row?.createdAt ?? null;
    });
  }

  async activitiesMany(workspaceIds: string[]): Promise<Map<string, Date>> {
    if (workspaceIds.length === 0) return new Map();

    const rows = await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      return tx
        .select({
          workspaceId: transactions.workspaceId,
          lastCreatedAt: max(transactions.createdAt),
        })
        .from(transactions)
        .where(inArray(transactions.workspaceId, workspaceIds))
        .groupBy(transactions.workspaceId);
    });

    const result = new Map<string, Date>();
    for (const row of rows) {
      if (row.lastCreatedAt) result.set(row.workspaceId, row.lastCreatedAt);
    }
    return result;
  }

  async watermark(userId: string, now: Date) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      await tx
        .update(pushPreferences)
        .set({ lastEvaluatedAt: now })
        .where(eq(pushPreferences.userId, userId));
    });
  }

  async watermarkMany(userIds: string[], now: Date): Promise<void> {
    if (userIds.length === 0) return;

    await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      await tx
        .update(pushPreferences)
        .set({ lastEvaluatedAt: now })
        .where(inArray(pushPreferences.userId, userIds));
    });
  }

  async finish({
    id,
    sent,
    failed,
    now,
  }: {
    id: string;
    sent: number;
    failed: number;
    now: Date;
  }) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      await tx
        .update(notificationDeliveries)
        .set({
          status: sent ? 'sent' : 'failed',
          sentDevices: sent,
          failedDevices: failed,
          sentAt: sent ? now : null,
        })
        .where(eq(notificationDeliveries.id, id));
    });
  }

  async prune(id: string, userId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      await tx
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.id, id),
            eq(pushSubscriptions.userId, userId),
          ),
        );
    });
  }

  async sent(id: string, userId: string, now: Date) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5000'`);
      await tx
        .update(pushSubscriptions)
        .set({ lastSentAt: now })
        .where(
          and(
            eq(pushSubscriptions.id, id),
            eq(pushSubscriptions.userId, userId),
          ),
        );
    });
  }
}
