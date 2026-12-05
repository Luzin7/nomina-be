import { UserRole } from '@constants/enums';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import {
  FindAccountPipe,
  type FindAccountRequest,
} from '@modules/account/features/find-account/find-account.dto';
import { parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';
import { DomainError } from '@shared/core/errors/DomainError';
import { z } from 'zod';
import { CommitStatementService } from './commit-statement.service';
import { StatementWorker } from '@modules/statement-import/workload/statement-worker';
import { StatementAdmissionGuard } from '@modules/statement-import/workload/statement-admission.guard';
import {
  type StatementCommitRequest,
  type StatementCommitResult,
} from '@modules/statement-import/repositories/statement-commit.repository';
import { buildStatementDecisions } from './statement-selections';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FIELD_BYTES = 256 * 1024;
const rowNumbers = z.array(z.number().int().min(1).max(10_000)).max(10_000);
const requestSchema = z
  .object({
    reviewToken: z.string().min(1).max(4096),
    balanceMode: z.enum(['apply', 'preserve_current']),
    groups: z
      .array(
        z
          .object({
            rows: rowNumbers.min(1),
            categoryId: z.string().uuid().optional(),
            categorySource: z
              .enum(['user_selected', 'merchant_history'])
              .optional(),
            confirmedOrdinary: z.boolean().optional(),
            confirmedDistinct: z.boolean().optional(),
          })
          .strict(),
      )
      .max(1_000),
    transferGroups: z
      .array(
        z
          .object({
            rows: rowNumbers.min(1),
            investmentAccountId: z.string().uuid(),
            investmentBalanceMode: z.enum(['apply', 'preserve_current']),
            expectedInvestmentBalanceCents: z.number().int().safe(),
            confirmedDistinct: z.boolean().optional(),
          })
          .strict(),
      )
      .max(1_000)
      .optional(),
    skippedRows: rowNumbers,
    linkedRows: z
      .array(
        z
          .object({
            row: z.number().int().min(1).max(10_000),
            transactionId: z.string().uuid(),
          })
          .strict(),
      )
      .max(10_000)
      .optional(),
  })
  .strict();

function parseRequest(value: unknown): z.infer<typeof requestSchema> {
  if (typeof value !== 'string' || value.length > MAX_FIELD_BYTES)
    throw new BadRequestException('Confira as opções de importação.');
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    throw new BadRequestException('Confira as opções de importação.');
  }
  const result = requestSchema.safeParse(data);
  if (!result.success)
    throw new BadRequestException('Confira as opções de importação.');
  return result.data;
}

function buildCommitRequest({
  user,
  accountId,
  raw,
  file,
}: {
  user: TokenPayloadSchema;
  accountId: string;
  raw: unknown;
  file: { buffer: Buffer } | undefined;
}): StatementCommitRequest {
  if (!file?.buffer) throw new BadRequestException('Escolha um arquivo OFX.');
  const payload = parseRequest(raw);
  const statement = parseOfxStatement(file.buffer);
  return {
    workspaceId: user.workspaceId,
    actorId: user.sub,
    accountId,
    file: file.buffer,
    reviewToken: payload.reviewToken,
    balanceMode: payload.balanceMode,
    decisions: buildStatementDecisions(statement.rows, payload),
  };
}

@ApiTags('Statement import')
@Controller('statement-import')
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
export class CommitStatementController {
  constructor(
    private readonly service: CommitStatementService,
    private readonly worker: StatementWorker,
  ) {}

  @Post(':accountId/commit')
  @HttpCode(200)
  @UseGuards(StatementAdmissionGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: MAX_FILE_BYTES,
        fieldSize: MAX_FIELD_BYTES,
        files: 1,
        fields: 1,
        parts: 2,
      },
    }),
  )
  async handle(
    @CurrentLoggedUser() user: TokenPayloadSchema,
    @Param(FindAccountPipe) { accountId }: FindAccountRequest,
    @Body('request') raw: unknown,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file?.buffer) throw new BadRequestException('Escolha um arquivo OFX.');
    return (await this.worker.execute({
      action: 'commit',
      user,
      accountId,
      raw,
      file: file.buffer,
    })) as Awaited<ReturnType<CommitStatementController['executeLocally']>>;
  }

  async executeLocally(
    user: TokenPayloadSchema,
    { accountId }: FindAccountRequest,
    raw: unknown,
    file: { buffer: Buffer } | undefined,
  ) {
    try {
      const result = await this.service.execute(
        buildCommitRequest({ user, accountId, raw, file }),
      );
      if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);
      return { data: result.value };
    } catch (error) {
      if (error instanceof DomainError) return ErrorPresenter.toHTTP(error);
      throw error;
    }
  }

  async persistLocally(
    user: TokenPayloadSchema,
    { accountId }: FindAccountRequest,
    raw: unknown,
    file: { buffer: Buffer } | undefined,
  ): Promise<{ data: StatementCommitResult }> {
    try {
      const result = await this.service.persist(
        buildCommitRequest({ user, accountId, raw, file }),
      );
      if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);
      return { data: result.value };
    } catch (error) {
      if (error instanceof DomainError) return ErrorPresenter.toHTTP(error);
      throw error;
    }
  }

  async completeLocally(workspaceId: string, result: StatementCommitResult) {
    return { data: await this.service.complete(workspaceId, result) };
  }
}
