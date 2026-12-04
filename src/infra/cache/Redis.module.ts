import { Global, Module } from '@nestjs/common';
import { CacheProvider } from './contracts/CacheProvider';
import { RedisService } from './redis/RedisService';
import { DatabaseModule } from '@infra/databases/Database.module';
import { StatementCacheReadGuard } from './statement-cache-read-guard';
import { CacheReadContext } from './cache-read-context';

@Global()
@Module({
  imports: [DatabaseModule],
  providers: [
    RedisService,
    StatementCacheReadGuard,
    CacheReadContext,
    {
      provide: CacheProvider,
      useExisting: RedisService,
    },
  ],
  exports: [RedisService, CacheProvider, CacheReadContext],
})
export class RedisModule {}
