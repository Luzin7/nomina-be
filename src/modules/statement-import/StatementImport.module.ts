import { DatabaseModule } from '@infra/databases/Database.module';
import { Module } from '@nestjs/common';
import { PreviewStatementController } from './features/preview-statement/preview-statement.controller';
import { PreviewStatementService } from './features/preview-statement/preview-statement.service';

@Module({
  imports: [DatabaseModule],
  controllers: [PreviewStatementController],
  providers: [PreviewStatementService],
})
export class StatementImportModule {}
