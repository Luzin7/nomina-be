import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { CacheReadContext } from '@infra/cache/cache-read-context';
import { RedisService } from '@infra/cache/redis/RedisService';
import { StatementCacheReadGuard } from '@infra/cache/statement-cache-read-guard';
import {
  DrizzleProvider,
  DrizzleTokenProvider,
} from '@infra/databases/drizzle/drizzle.provider';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { AccountRepositoryImplementation } from '@infra/databases/drizzle/repositories/account.repository';
import { DrizzleStatementCacheInvalidationRepository } from '@infra/databases/drizzle/repositories/statement-cache-invalidation.repository';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { DrizzleStatementCommitRepository } from '@infra/databases/drizzle/repositories/statement-commit.repository';
import { DrizzleStatementMerchantRepository } from '@infra/databases/drizzle/repositories/statement-merchant.repository';
import { DrizzleStatementRevisionRepository } from '@infra/databases/drizzle/repositories/statement-revision.repository';
import { WorkspaceRepositoryImplementation } from '@infra/databases/drizzle/repositories/workspace.repository';
import { env } from '@infra/env';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { StatementCacheInvalidationService } from '@modules/statement-import/cache/statement-cache-invalidation.service';
import { CommitStatementController } from '@modules/statement-import/features/commit-statement/commit-statement.controller';
import { CommitStatementService } from '@modules/statement-import/features/commit-statement/commit-statement.service';
import { PreviewStatementController } from '@modules/statement-import/features/preview-statement/preview-statement.controller';
import { PreviewStatementService } from '@modules/statement-import/features/preview-statement/preview-statement.service';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { StatementCacheInvalidationRepository } from '@modules/statement-import/repositories/statement-cache-invalidation.repository';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
import { StatementCommitRepository } from '@modules/statement-import/repositories/statement-commit.repository';
import { StatementMerchantRepository } from '@modules/statement-import/repositories/statement-merchant.repository';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { WorkspaceRepository } from '@modules/workspace/repositories/contracts/WorkspaceRepository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DateModule } from '@providers/date/Date.module';
import { normalizePemNewlines } from '@utils/normalizePemNewlines';
import { StatementAdmission } from './statement-admission';
import { StatementAdmissionGuard } from './statement-admission.guard';
import { StatementWorker } from './statement-worker';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DateModule,
    JwtModule.registerAsync({
      useFactory: () => ({
        signOptions: { algorithm: 'RS256' as const },
        privateKey: normalizePemNewlines(env.JWT_PRIVATE_KEY),
        publicKey: normalizePemNewlines(env.JWT_PUBLIC_KEY),
      }),
    }),
  ],
  controllers: [PreviewStatementController, CommitStatementController],
  providers: [
    DrizzleProvider,
    DrizzleTokenProvider,
    DrizzleService,
    CacheReadContext,
    StatementCacheReadGuard,
    RedisService,
    { provide: CacheProvider, useExisting: RedisService },
    { provide: AccountRepository, useClass: AccountRepositoryImplementation },
    {
      provide: WorkspaceRepository,
      useClass: WorkspaceRepositoryImplementation,
    },
    {
      provide: StatementCandidateRepository,
      useClass: DrizzleStatementCandidateRepository,
    },
    {
      provide: StatementCommitRepository,
      useClass: DrizzleStatementCommitRepository,
    },
    {
      provide: StatementMerchantRepository,
      useClass: DrizzleStatementMerchantRepository,
    },
    {
      provide: StatementRevisionRepository,
      useClass: DrizzleStatementRevisionRepository,
    },
    {
      provide: StatementCacheInvalidationRepository,
      useClass: DrizzleStatementCacheInvalidationRepository,
    },
    GetWorkspaceTimezoneService,
    StatementCacheInvalidationService,
    StatementPreviewTokenService,
    PreviewStatementService,
    CommitStatementService,
    StatementAdmission,
    StatementAdmissionGuard,
    { provide: StatementWorker, useFactory: () => new StatementWorker() },
  ],
})
export class StatementWorkerModule {}
