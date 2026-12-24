import {
  ShoppingProductRecord,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { Injectable } from '@nestjs/common';
import { Service } from '@shared/core/contracts/Service';
import { Either, right } from '@shared/core/errors/Either';

export interface SearchShoppingProductsRequest {
  workspaceId: string;
  q: string;
  limit: number;
}

@Injectable()
export class SearchShoppingProductsService implements Service<
  SearchShoppingProductsRequest,
  Error,
  ShoppingProductRecord[]
> {
  constructor(private readonly shoppingRepository: ShoppingRepository) {}

  async execute(
    request: SearchShoppingProductsRequest,
  ): Promise<Either<Error, ShoppingProductRecord[]>> {
    const products = await this.shoppingRepository.searchProducts(
      request.workspaceId,
      request.q,
      request.limit,
    );

    return right(products);
  }
}
