import { DatabaseModule } from '@infra/databases/Database.module';
import { DrizzleStatementCandidateRepository } from '@infra/databases/drizzle/repositories/statement-candidate.repository';
import { WorkspaceModule } from '@modules/workspace/Workspace.module';
import { Module } from '@nestjs/common';
import { DateModule } from '@providers/date/Date.module';
import { PreviewStatementController } from './features/preview-statement/preview-statement.controller';
import { PreviewStatementService } from './features/preview-statement/preview-statement.service';
import { StatementCandidateRepository } from './repositories/statement-candidate.repository';
import { StatementPreviewTokenService } from './preview/statement-preview-token.service';

@Module({
  imports: [DatabaseModule, WorkspaceModule, DateModule],
  controllers: [PreviewStatementController],
  providers: [
    PreviewStatementService,
    StatementPreviewTokenService,
    {
      provide: StatementCandidateRepository,
      useClass: DrizzleStatementCandidateRepository,
    },
  ],
})
export class StatementImportModule {}
