import { UserRole } from '@constants/enums';
import { ListFrequentTransactionsService } from '@modules/transaction/features/list-frequent-transactions/list-frequent-transactions.service';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

@UseGuards(RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
@Controller('transaction')
export class ListFrequentTransactionsController {
  constructor(private readonly service: ListFrequentTransactionsService) {}
  @Get('frequent')
  async handle(@CurrentLoggedUser() { workspaceId }: TokenPayloadSchema) {
    return { data: await this.service.execute(workspaceId) };
  }
}
