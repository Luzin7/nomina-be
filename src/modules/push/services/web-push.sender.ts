import { env } from '@infra/env';
import { PushTimeoutError } from '@modules/push/errors/PushTimeoutError';
import { PushServiceNotConfiguredError } from '@modules/push/errors/PushServiceNotConfiguredError';
import { PushDnsGuard } from '@modules/push/services/push-dns.guard';
import { Injectable } from '@nestjs/common';
import { Agent } from 'node:https';
import { type LookupFunction } from 'node:net';
import * as webPush from 'web-push';

export type PushKind = 'weekly_checkin' | 'hiatus_rescue';
const payloads: Record<
  PushKind,
  { type: PushKind; title: string; body: string; url: string; tag: string }
> = {
  weekly_checkin: {
    type: 'weekly_checkin',
    title: 'Check-in semanal do Nomina',
    body: 'Leva 60 segundos para bater o saldo e ver como está seu mês.',
    url: '/dashboard?checkin=1',
    tag: 'nomina-weekly-checkin',
  },
  hiatus_rescue: {
    type: 'hiatus_rescue',
    title: 'Bora atualizar seu mês em 10s?',
    body: 'Faz alguns dias desde seu último lançamento. Acerte o saldo rápido sem digitar tudo.',
    url: '/dashboard?reconcile=1',
    tag: 'nomina-hiatus-rescue',
  },
};

@Injectable()
export class WebPushSender {
  constructor(private readonly guard: PushDnsGuard) {}
  async send(
    subscription: webPush.PushSubscription,
    type: PushKind,
  ): Promise<void> {
    const {
      VAPID_PUBLIC_KEY: publicKey,
      VAPID_PRIVATE_KEY: privateKey,
      VAPID_SUBJECT: subject,
    } = env;
    if (!publicKey || !privateKey || !subject)
      throw new PushServiceNotConfiguredError();
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const addresses = await Promise.race([
      this.guard.resolve(subscription.endpoint),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new PushTimeoutError()), 8000);
      }),
    ]).finally(() => clearTimeout(timer));
    const host = new URL(subscription.endpoint).hostname;
    const pinned: LookupFunction = (hostname, options, callback) => {
      if (hostname !== host)
        return callback(new Error('Invalid push hostname'), '', 4);
      const selected = addresses.find(
        (entry) => !options.family || entry.family === options.family,
      );
      if (!selected) return callback(new Error('No permitted address'), '', 4);
      return callback(null, selected.address, selected.family);
    };
    const agent = new Agent({
      keepAlive: false,
      autoSelectFamily: false,
      lookup: pinned,
    });
    try {
      const remaining = Math.max(1, 8000 - (Date.now() - started));
      await Promise.race([
        webPush.sendNotification(subscription, JSON.stringify(payloads[type]), {
          vapidDetails: { subject, publicKey, privateKey },
          TTL: type === 'weekly_checkin' ? 43200 : 86400,
          urgency: 'high',
          timeout: remaining,
          agent,
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            agent.destroy();
            reject(new PushTimeoutError());
          }, remaining);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      agent.destroy();
    }
  }
}
