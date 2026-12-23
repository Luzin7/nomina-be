import {
  MissingShoppingProductsResult,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { previousMonths } from '@modules/shopping/shopping';
import { Injectable } from '@nestjs/common';
import { Service } from '@shared/core/contracts/Service';
import { Either, right } from '@shared/core/errors/Either';

export interface GetMissingShoppingProductsRequest {
  workspaceId: string;
  monthKey: string;
}

@Injectable()
export class GetMissingShoppingProductsService implements Service<
  GetMissingShoppingProductsRequest,
  Error,
  MissingShoppingProductsResult
> {
  constructor(private readonly shoppingRepository: ShoppingRepository) {}

  async execute(
    request: GetMissingShoppingProductsRequest,
  ): Promise<Either<Error, MissingShoppingProductsResult>> {
    const result = await this.shoppingRepository.findMissingProducts(
      request.workspaceId,
      request.monthKey,
      previousMonths(request.monthKey),
    );

    return right(result);
  }
}
