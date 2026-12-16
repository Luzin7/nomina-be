import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { pushPreferences } from '@infra/databases/drizzle/schema';
import { PushPreferencesInput } from '@modules/push/features/preferences/push-preferences.dto';
import { PushPreferenceRepository } from '@modules/push/repositories/contracts/push-preference.repository';
import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

@Injectable()
export class PushPreferenceRepositoryImplementation implements PushPreferenceRepository {
  constructor(private readonly drizzle: DrizzleService) {}
  async find(userId: string): Promise<PushPreferencesInput | null> {
    const [row] = await this.drizzle.db
      .select({
        enabled: pushPreferences.enabled,
        weeklyCheckinEnabled: pushPreferences.weeklyCheckinEnabled,
        weeklyCheckinDay: pushPreferences.weeklyCheckinDay,
        weeklyCheckinHour: pushPreferences.weeklyCheckinHour,
        hiatusRescueEnabled: pushPreferences.hiatusRescueEnabled,
        timezone: pushPreferences.timezone,
      })
      .from(pushPreferences)
      .where(eq(pushPreferences.userId, userId));
    return row ?? null;
  }

  async ensure(
    userId: string,
    workspaceId: string,
    timezone: string,
  ): Promise<void> {
    await this.drizzle.db
      .insert(pushPreferences)
      .values({ userId, workspaceId, timezone })
      .onConflictDoUpdate({
        target: pushPreferences.userId,
        set: { workspaceId, enabled: true, timezone, updatedAt: new Date() },
      });
  }

  async update(
    userId: string,
    workspaceId: string,
    input: PushPreferencesInput,
  ): Promise<void> {
    await this.drizzle.db
      .insert(pushPreferences)
      .values({ userId, workspaceId, ...input })
      .onConflictDoUpdate({
        target: pushPreferences.userId,
        set: { workspaceId, ...input, updatedAt: new Date() },
      });
  }
}
