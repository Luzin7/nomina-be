import { env } from '@infra/env';
import { SkipAllRateLimits } from '@infra/http/throttling/decorators';
import { StatementCacheRepairJob } from '@modules/statement-import/cache/statement-cache-repair.job';
import { isAuthorizedCronCall } from '@shared/auth/is-authorized-cron-call';
import {
  Controller,
  HttpCode,
  Logger,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApiKey } from '@providers/auth/decorators/ApiKey.decorator';
import { Public } from '@providers/auth/decorators/IsPublic.decorator';

@ApiTags('Statement import')
@Controller('internal')
export class StatementCacheRepairController {
  private readonly logger = new Logger(StatementCacheRepairController.name);

  constructor(private readonly job: StatementCacheRepairJob) {}

  @Public()
  @SkipAllRateLimits()
  @Post('statement-import-cache-repair')
  @HttpCode(200)
  async handle(@ApiKey() apiKey: string) {
    if (!isAuthorizedCronCall(apiKey, env.CRON_API_KEY))
      throw new UnauthorizedException('Chave de CRON inválida ou ausente');
    const result = await this.job.execute();
    this.logger.log(
      `Statement cache repair: status=${result.status} processed=${result.processed}`,
    );
    if (result.status === 'pending')
      throw new ServiceUnavailableException(
        'Há atualizações pendentes para tentar novamente.',
      );
    return result;
  }
}
