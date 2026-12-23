import { ShoppingProductNotFoundError } from '@modules/shopping/errors';
import { ShoppingRepository } from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { Injectable } from '@nestjs/common';
import { Service } from '@shared/core/contracts/Service';
import { Either, left, right } from '@shared/core/errors/Either';

export interface DismissMissingShoppingProductRequest {
  workspaceId: string;
  monthKey: string;
  productId: string;
}

@Injectable()
export class DismissMissingShoppingProductService implements Service<
  DismissMissingShoppingProductRequest,
  Error,
  { ok: true }
> {
  constructor(private readonly shoppingRepository: ShoppingRepository) {}

  async execute(
    request: DismissMissingShoppingProductRequest,
  ): Promise<Either<Error, { ok: true }>> {
    const product = await this.shoppingRepository.findProductById(
      request.workspaceId,
      request.productId,
    );
    if (!product) return left(new ShoppingProductNotFoundError());

    await this.shoppingRepository.dismissMissingProduct(
      request.workspaceId,
      request.monthKey,
      request.productId,
    );

    return right({ ok: true });
  }
}
