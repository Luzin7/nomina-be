import {
  CacheProvider,
  LockHandle,
} from '@infra/cache/contracts/CacheProvider';
import { RedisUnavailableError } from '@infra/cache/redis/errors/RedisUnavailableError';
import { env } from '@infra/env';
import { NotificationDeliveryRepository } from '@modules/push/repositories/contracts/notification-delivery.repository';
import {
  DispatchDevice,
  DispatchPreference,
  PushDispatchRepository,
} from '@modules/push/repositories/contracts/push-dispatch.repository';
import { evaluatePushTriggers } from '@modules/push/services/evaluate-push-triggers';
import {
  PushKind,
  WebPushSender,
} from '@modules/push/services/web-push.sender';
import { Injectable, Logger } from '@nestjs/common';

type Summary = {
  outcome:
    | 'disabled'
    | 'nothing-due'
    | 'success'
    | 'partial-failure'
    | 'total-failure';
  evaluatedCount: number;
  sentCount: number;
  failedCount: number;
  prunedSubscriptions: number;
  remainingCount: number;
  lockBusy: boolean;
};
@Injectable()
export class DispatchPushNotificationsService {
  private readonly logger = new Logger(DispatchPushNotificationsService.name);

  constructor(
    private readonly repository: PushDispatchRepository,
    private readonly deliveries: NotificationDeliveryRepository,
    private readonly sender: WebPushSender,
    private readonly cache: CacheProvider,
  ) {}

  async execute(): Promise<Summary> {
    const summary: Summary = {
      outcome: 'nothing-due',
      evaluatedCount: 0,
      sentCount: 0,
      failedCount: 0,
      prunedSubscriptions: 0,
      remainingCount: 0,
      lockBusy: false,
    };
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
      this.logger.error('step=configuration outcome=disabled');
      return { ...summary, outcome: 'disabled' };
    }
    let lock: LockHandle | null;
    try {
      lock = await this.cache.acquireLock(
        'job:dispatch-push-notifications',
        240,
      );
    } catch (error) {
      if (!(error instanceof RedisUnavailableError)) throw error;
      this.logFailure('acquire-lock', error);
      return this.dispatch(summary);
    }
    if (!lock) return { ...summary, lockBusy: true };
    try {
      return await this.dispatch(summary);
    } finally {
      try {
        if (!(await this.cache.releaseLock(lock)))
          this.logger.warn('step=release-lock result=not-released');
      } catch (error) {
        this.logFailure('release-lock', error);
      }
    }
  }

  private logFailure(step: string, error: unknown): void {
    const errorClass =
      error instanceof Error ? error.constructor.name : 'UnknownError';
    this.logger.warn(`step=${step} errorClass=${errorClass}`);
  }

  private async dispatch(summary: Summary): Promise<Summary> {
    const deadline = Date.now() + 25000;
    const started = new Date();
    const seen = new Set<string>();
    let users: DispatchPreference[];
    do {
      users = await this.repository.batch(started);
      const fresh = users.filter((user) => !seen.has(user.userId));
      if (!fresh.length) break;
      const processedInPage = await this.processBatchPage({
        fresh,
        seen,
        deadline,
        summary,
      });
      if (processedInPage < fresh.length) {
        summary.remainingCount = users.length - processedInPage;
        this.logger.warn('step=dispatch budgetExhausted=true');
        break;
      }
    } while (users.length === 25);
    summary.outcome = this.resolveOutcome(summary);
    if (summary.outcome === 'partial-failure')
      this.logger.error('step=dispatch outcome=partial-failure');
    return summary;
  }

  private async processBatchPage({
    fresh,
    seen,
    deadline,
    summary,
  }: {
    fresh: DispatchPreference[];
    seen: Set<string>;
    deadline: number;
    summary: Summary;
  }): Promise<number> {
    let processedInPage = 0;
    for (const preference of fresh) {
      if (Date.now() + 8000 >= deadline) break;
      const completed = await this.processAndRotate(
        preference,
        deadline,
        summary,
      );
      if (!completed) break;
      seen.add(preference.userId);
      processedInPage++;
      summary.evaluatedCount++;
    }
    return processedInPage;
  }

  private resolveOutcome(summary: Summary): Summary['outcome'] {
    if (summary.failedCount && summary.sentCount) return 'partial-failure';
    if (summary.failedCount) return 'total-failure';
    if (summary.sentCount) return 'success';
    return 'nothing-due';
  }

  private async processAndRotate(
    preference: DispatchPreference,
    deadline: number,
    summary: Summary,
  ): Promise<boolean> {
    try {
      if (!(await this.process(preference, deadline, summary))) return false;
    } catch (error) {
      this.logFailure('process-preference', error);
      summary.failedCount++;
    }
    try {
      await this.repository.watermark(preference.userId, new Date());
    } catch (error) {
      this.logFailure('watermark', error);
      summary.failedCount++;
    }
    return true;
  }

  private async process(
    preference: DispatchPreference,
    deadline: number,
    summary: Summary,
  ) {
    const { userId, workspaceId } = preference;
    if (!(await this.repository.active(userId, workspaceId))) {
      await this.repository.disable(userId);
      return true;
    }
    const now = new Date();
    const [lastActivity, sentLastSevenDays] = await Promise.all([
      this.repository.activity(workspaceId),
      this.deliveries.countSent(userId, new Date(now.getTime() - 7 * 86400000)),
    ]);
    const latest = await this.repository.preference(userId, workspaceId);
    if (!latest) return true;
    const trigger = evaluatePushTriggers({
      now,
      timezone: latest.timezone,
      weeklyEnabled: latest.weeklyCheckinEnabled,
      weeklyDay: latest.weeklyCheckinDay,
      weeklyHour: latest.weeklyCheckinHour,
      hiatusEnabled: latest.hiatusRescueEnabled,
      lastActivity,
      sentLastSevenDays,
    });
    if (!trigger) return true;
    if (Date.now() + 8000 >= deadline) return false;
    const devices = await this.repository.devices(userId);
    if (!devices.length) return true;
    if (!(await this.repository.active(userId, workspaceId))) return true;
    const id = await this.deliveries.claim({ userId, workspaceId, ...trigger });
    if (!id) return true;
    await this.sendDevices({
      id,
      userId,
      devices,
      type: trigger.type,
      deadline,
      summary,
    });
    return true;
  }

  private async sendDevices({
    id,
    userId,
    devices,
    type,
    deadline,
    summary,
  }: {
    id: string;
    userId: string;
    devices: DispatchDevice[];
    type: PushKind;
    deadline: number;
    summary: Summary;
  }): Promise<void> {
    let sent = 0;
    let failed = 0;
    try {
      for (let offset = 0; offset < devices.length; offset += 3) {
        if (Date.now() + 8000 >= deadline) {
          failed += devices.length - offset;
          this.logger.warn(
            `step=dispatch-budget remaining=${devices.length - offset}`,
          );
          break;
        }
        const outcomes = await Promise.all(
          devices
            .slice(offset, offset + 3)
            .map((device) => this.sendDevice(userId, device, type, summary)),
        );
        sent += outcomes.filter(Boolean).length;
        failed += outcomes.filter((outcome) => !outcome).length;
      }
    } catch (error) {
      failed = Math.max(failed, devices.length - sent);
      this.logFailure('dispatch-devices', error);
      throw error;
    } finally {
      await this.finishDelivery({ id, sent, failed, now: new Date() });
    }
    summary.sentCount += sent;
    summary.failedCount += failed;
  }

  private async finishDelivery(input: {
    id: string;
    sent: number;
    failed: number;
    now: Date;
  }): Promise<void> {
    try {
      await this.repository.finish(input);
    } catch (error) {
      this.logFailure('finish-delivery', error);
      throw error;
    }
  }

  private async sendDevice(
    userId: string,
    device: DispatchDevice,
    type: PushKind,
    summary: Summary,
  ): Promise<boolean> {
    try {
      await this.sender.send(
        {
          endpoint: device.endpoint,
          keys: { p256dh: device.p256dh, auth: device.auth },
        },
        type,
      );
      await this.repository.sent(device.id, userId, new Date());
      return true;
    } catch (error) {
      this.logFailure('send-device', error);
      const status =
        typeof error === 'object' && error !== null && 'statusCode' in error
          ? error.statusCode
          : undefined;
      if (status === 404 || status === 410) {
        await this.repository.prune(device.id, userId);
        summary.prunedSubscriptions++;
      }
      return false;
    }
  }
}
