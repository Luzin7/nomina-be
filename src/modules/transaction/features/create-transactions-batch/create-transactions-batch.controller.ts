import { UserRole } from '@constants/enums';
import { RATE_LIMITS } from '@constants/rateLimits';
import { LimitByUser } from '@infra/http/throttling/decorators';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import {
  CreateTransactionsBatchPipe,
  type CreateTransactionsBatchRequest,
} from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.dto';
import { CreateTransactionsBatchService } from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.service';
import { TransactionPresenter } from '@modules/transaction/presenters/Transaction.presenter';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Idempotent } from '@providers/auth/decorators/Idempotency.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

@UseGuards(RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
@Controller('transaction')
export class CreateTransactionsBatchController {
  constructor(private readonly service: CreateTransactionsBatchService) {}

  @Post('batch')
  @LimitByUser(RATE_LIMITS.userRoute.batch)
  @Idempotent()
  @HttpCode(201)
  async handle(
    @CurrentLoggedUser() { sub, workspaceId }: TokenPayloadSchema,
    @Body(CreateTransactionsBatchPipe) body: CreateTransactionsBatchRequest,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    const result = await this.service.execute({
      ...body,
      sub,
      workspaceId,
      idempotencyKey,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);
    const { transactions, categoryResolutions, skippedDuplicatesCount } =
      result.value;
    return {
      data: {
        createdCount: transactions.length,
        skippedDuplicatesCount,
        transactions: transactions.map((item) =>
          TransactionPresenter.toHTTP(item),
        ),
        categoryResolutions: categoryResolutions.map((item, index) => ({
          transactionId: transactions[index].id,
          confidence: item.confidence,
          source: item.source,
        })),
      },
    };
  }
}
