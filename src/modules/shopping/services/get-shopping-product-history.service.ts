import { ShoppingProductNotFoundError } from '@modules/shopping/errors';
import {
  ShoppingProductHistoryEntry,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { Injectable } from '@nestjs/common';
import { Service } from '@shared/core/contracts/Service';
import { Either, left, right } from '@shared/core/errors/Either';

export interface GetShoppingProductHistoryRequest {
  workspaceId: string;
  productId: string;
  limit: number;
}

@Injectable()
export class GetShoppingProductHistoryService implements Service<
  GetShoppingProductHistoryRequest,
  Error,
  ShoppingProductHistoryEntry[]
> {
  constructor(private readonly shoppingRepository: ShoppingRepository) {}

  async execute(
    request: GetShoppingProductHistoryRequest,
  ): Promise<Either<Error, ShoppingProductHistoryEntry[]>> {
    const product = await this.shoppingRepository.findProductById(
      request.workspaceId,
      request.productId,
    );
    if (!product) return left(new ShoppingProductNotFoundError());

    const history = await this.shoppingRepository.findProductHistory(
      request.workspaceId,
      request.productId,
      request.limit,
    );

    return right(history);
  }
}
