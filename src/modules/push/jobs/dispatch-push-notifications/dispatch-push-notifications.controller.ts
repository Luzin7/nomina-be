import { env } from '@infra/env';
import { SkipAllRateLimits } from '@infra/http/throttling/decorators';
import { DispatchPushNotificationsService } from '@modules/push/jobs/dispatch-push-notifications/dispatch-push-notifications.service';
import { isAuthorizedCronCall } from '@modules/transaction/jobs/is-authorized-cron-call';
import {
  Controller,
  HttpCode,
  InternalServerErrorException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiKey } from '@providers/auth/decorators/ApiKey.decorator';
import { Public } from '@providers/auth/decorators/IsPublic.decorator';

@Controller('internal')
export class DispatchPushNotificationsController {
  constructor(private readonly service: DispatchPushNotificationsService) {}
  @Public()
  @SkipAllRateLimits()
  @Post('dispatch-push-notifications')
  @HttpCode(200)
  async handle(@ApiKey() key: string) {
    if (!isAuthorizedCronCall(key, env.CRON_API_KEY))
      throw new UnauthorizedException('Chave de CRON inválida ou ausente');
    const result = await this.service.execute();
    if (result.outcome === 'total-failure')
      throw new InternalServerErrorException(result);
    return result;
  }
}
