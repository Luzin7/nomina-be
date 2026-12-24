import { ShoppingCheckoutNotFoundError } from '@modules/shopping/errors';
import {
  ShoppingCheckoutDetailRecord,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { Injectable } from '@nestjs/common';
import { Service } from '@shared/core/contracts/Service';
import { Either, left, right } from '@shared/core/errors/Either';

export interface GetShoppingCheckoutRequest {
  workspaceId: string;
  checkoutId: string;
}

@Injectable()
export class GetShoppingCheckoutService implements Service<
  GetShoppingCheckoutRequest,
  Error,
  ShoppingCheckoutDetailRecord
> {
  constructor(private readonly shoppingRepository: ShoppingRepository) {}

  async execute(
    request: GetShoppingCheckoutRequest,
  ): Promise<Either<Error, ShoppingCheckoutDetailRecord>> {
    const checkout = await this.shoppingRepository.findCheckoutDetailById(
      request.workspaceId,
      request.checkoutId,
    );
    if (!checkout) return left(new ShoppingCheckoutNotFoundError());

    return right(checkout);
  }
}
