import { RedisModule } from '@infra/cache/Redis.module';
import { DispatchPushNotificationsController } from '@modules/push/jobs/dispatch-push-notifications/dispatch-push-notifications.controller';
import { DispatchPushNotificationsService } from '@modules/push/jobs/dispatch-push-notifications/dispatch-push-notifications.service';
import {
  PushDnsGuard,
  PushDnsResolver,
  SystemPushDnsResolver,
} from '@modules/push/services/push-dns.guard';
import { WebPushSender } from '@modules/push/services/web-push.sender';
import { DatabaseModule } from '@infra/databases/Database.module';
import { PushController } from '@modules/push/push.controller';
import { PushService } from '@modules/push/push.service';
import { Module } from '@nestjs/common';

@Module({
  imports: [DatabaseModule, RedisModule],
  controllers: [PushController, DispatchPushNotificationsController],
  providers: [
    PushService,
    DispatchPushNotificationsService,
    PushDnsGuard,
    WebPushSender,
    { provide: PushDnsResolver, useClass: SystemPushDnsResolver },
  ],
})
export class PushModule {}
