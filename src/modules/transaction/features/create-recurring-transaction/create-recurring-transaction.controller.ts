import { UserRole } from '@constants/enums';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import { RecurringTransactionPresenter } from '@modules/transaction/presenters/RecurringTransaction.presenter';
import { FirstOccurrenceMustBeTodayError } from '@modules/transaction/errors';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Idempotent } from '@providers/auth/decorators/Idempotency.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';
import { statusCode } from '@shared/core/types/statusCode';
import {
  CreateRecurringTransactionPipe,
  type CreateRecurringTransactionRequest,
} from './create-recurring-transaction.dto';
import { CreateRecurringTransactionService } from './create-recurring-transaction.service';

@UseGuards(RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
@ApiTags('Recurring Transaction')
@Controller('transaction')
export class CreateRecurringTransactionController {
  constructor(private readonly service: CreateRecurringTransactionService) {}

  @Post('recurring')
  @Idempotent()
  @HttpCode(statusCode.CREATED)
  async handle(
    @CurrentLoggedUser() { sub, workspaceId }: TokenPayloadSchema,
    @Body(CreateRecurringTransactionPipe)
    body: CreateRecurringTransactionRequest,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    const data = await this.service.executeDetailed({
      ...body,
      sub,
      workspaceId,
      idempotencyKey,
    });

    if (data.isLeft()) {
      return ErrorPresenter.toHTTP(data.value);
    }

    return {
      data: {
        ...RecurringTransactionPresenter.toHTTP(data.value.recurring),
        firstTransactionId: data.value.firstTransaction?.id ?? null,
      },
    };
  }

  @Post('recurring/with-first')
  @Idempotent()
  @HttpCode(statusCode.CREATED)
  async handleWithFirst(
    @CurrentLoggedUser() user: TokenPayloadSchema,
    @Body(CreateRecurringTransactionPipe)
    body: CreateRecurringTransactionRequest,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    if (!body.firstOccurrenceDate)
      return ErrorPresenter.toHTTP(new FirstOccurrenceMustBeTodayError());
    return this.handle(user, body, idempotencyKey);
  }
}
