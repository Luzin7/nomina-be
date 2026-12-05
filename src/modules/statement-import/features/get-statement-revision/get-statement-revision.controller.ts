import { UserRole } from '@constants/enums';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { Controller, Get, Header } from '@nestjs/common';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

@Controller('statement-import')
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
export class GetStatementRevisionController {
  constructor(private readonly repository: StatementRevisionRepository) {}

  @Get('revision')
  @Header('Cache-Control', 'no-store')
  async handle(@CurrentLoggedUser() user: TokenPayloadSchema) {
    const revision = await this.repository.find(user.workspaceId);
    return { data: { workspaceId: user.workspaceId, revision } };
  }
}
