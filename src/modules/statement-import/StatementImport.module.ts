import { DatabaseModule } from '@infra/databases/Database.module';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { DrizzleStatementMerchantRepository } from '@infra/databases/drizzle/repositories/statement-merchant.repository';
import { StatementMerchantRepository } from '@modules/statement-import/repositories/statement-merchant.repository';
import { DrizzleStatementCommitRepository } from '@infra/databases/drizzle/repositories/statement-commit.repository';
import { DrizzleStatementCacheInvalidationRepository } from '@infra/databases/drizzle/repositories/statement-cache-invalidation.repository';
import { WorkspaceModule } from '@modules/workspace/Workspace.module';
import { Module } from '@nestjs/common';
import { StatementAdmission } from './workload/statement-admission';
import { StatementAdmissionGuard } from './workload/statement-admission.guard';
import { StatementWorker } from './workload/statement-worker';
import { DateModule } from '@providers/date/Date.module';
import { PreviewStatementController } from './features/preview-statement/preview-statement.controller';
import { PreviewStatementService } from './features/preview-statement/preview-statement.service';
import { StatementCandidateRepository } from './repositories/statement-candidate.repository';
import { StatementPreviewTokenService } from './preview/statement-preview-token.service';
import { StatementCommitRepository } from './repositories/statement-commit.repository';
import { StatementCacheInvalidationRepository } from './repositories/statement-cache-invalidation.repository';
import { CommitStatementService } from './features/commit-statement/commit-statement.service';
import { CommitStatementController } from './features/commit-statement/commit-statement.controller';
import { StatementCacheInvalidationService } from './cache/statement-cache-invalidation.service';
import { StatementCacheRepairJob } from './cache/statement-cache-repair.job';
import { StatementCacheRepairController } from './cache/statement-cache-repair.controller';
import { DrizzleStatementRevisionRepository } from '@infra/databases/drizzle/repositories/statement-revision.repository';
import { StatementRevisionRepository } from './repositories/statement-revision.repository';
import { GetStatementRevisionController } from './features/get-statement-revision/get-statement-revision.controller';

@Module({
  imports: [DatabaseModule, WorkspaceModule, DateModule],
  controllers: [
    PreviewStatementController,
    CommitStatementController,
    StatementCacheRepairController,
    GetStatementRevisionController,
  ],
  providers: [
    StatementAdmission,
    StatementAdmissionGuard,
    { provide: StatementWorker, useFactory: () => new StatementWorker() },
    PreviewStatementService,
    {
      provide: StatementMerchantRepository,
      useClass: DrizzleStatementMerchantRepository,
    },
    CommitStatementService,
    StatementCacheInvalidationService,
    StatementCacheRepairJob,
    StatementPreviewTokenService,
    {
      provide: StatementRevisionRepository,
      useClass: DrizzleStatementRevisionRepository,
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
      provide: StatementCacheInvalidationRepository,
      useClass: DrizzleStatementCacheInvalidationRepository,
    },
  ],
})
export class StatementImportModule {}
