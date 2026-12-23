import {
  ShoppingCheckoutDetailRecord,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { Injectable } from '@nestjs/common';
import { Service } from '@shared/core/contracts/Service';
import { Either, right } from '@shared/core/errors/Either';

export interface GetShoppingByTransactionRequest {
  workspaceId: string;
  transactionId: string;
}

@Injectable()
export class GetShoppingByTransactionService implements Service<
  GetShoppingByTransactionRequest,
  Error,
  { checkout: ShoppingCheckoutDetailRecord | null }
> {
  constructor(private readonly shoppingRepository: ShoppingRepository) {}

  async execute(
    request: GetShoppingByTransactionRequest,
  ): Promise<Either<Error, { checkout: ShoppingCheckoutDetailRecord | null }>> {
    const checkout = await this.shoppingRepository.findCheckoutByTransactionId(
      request.workspaceId,
      request.transactionId,
    );

    return right({ checkout });
  }
}
