import { UserRole } from '@constants/enums';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import {
  FindAccountPipe,
  type FindAccountRequest,
} from '@modules/account/features/find-account/find-account.dto';
import {
  BadRequestException,
  Controller,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';
import { PreviewStatementService } from './preview-statement.service';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

@ApiTags('Statement import')
@Controller('statement-import')
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
export class PreviewStatementController {
  constructor(private readonly service: PreviewStatementService) {}

  @Post(':accountId/preview')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0, parts: 1 },
    }),
  )
  async handle(
    @CurrentLoggedUser() { workspaceId, sub }: TokenPayloadSchema,
    @Param(FindAccountPipe) { accountId }: FindAccountRequest,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file?.buffer) throw new BadRequestException('Escolha um arquivo OFX.');
    const result = await this.service.execute({
      workspaceId,
      actorId: sub,
      accountId,
      file: file.buffer,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);
    return { data: result.value };
  }
}
