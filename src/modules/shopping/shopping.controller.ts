import { UserRole } from '@constants/enums';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import { ShoppingPresenter } from '@modules/shopping/presenters/shopping.presenter';
import { CreateShoppingCheckoutService } from '@modules/shopping/services/create-shopping-checkout.service';
import { DismissMissingShoppingProductService } from '@modules/shopping/services/dismiss-missing-shopping-product.service';
import { GetCurrentShoppingTripService } from '@modules/shopping/services/get-current-shopping-trip.service';
import { GetMissingShoppingProductsService } from '@modules/shopping/services/get-missing-shopping-products.service';
import { GetShoppingByTransactionService } from '@modules/shopping/services/get-shopping-by-transaction.service';
import { GetShoppingCheckoutService } from '@modules/shopping/services/get-shopping-checkout.service';
import { GetShoppingProductHistoryService } from '@modules/shopping/services/get-shopping-product-history.service';
import { SearchShoppingProductsService } from '@modules/shopping/services/search-shopping-products.service';
import {
  type CheckoutInput,
  CheckoutPipe,
  type DismissInput,
  DismissPipe,
  type HistoryQuery,
  HistoryQueryPipe,
  IdParamPipe,
  type MonthQuery,
  MonthQueryPipe,
  type ProductsQuery,
  ProductsQueryPipe,
} from '@modules/shopping/shopping.dto';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';
import { statusCode } from '@shared/core/types/statusCode';

@UseGuards(RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
@ApiTags('Shopping')
@Controller('shopping')
export class ShoppingController {
  constructor(
    private readonly getCurrentTrip: GetCurrentShoppingTripService,
    private readonly searchProducts: SearchShoppingProductsService,
    private readonly getMissing: GetMissingShoppingProductsService,
    private readonly dismissMissing: DismissMissingShoppingProductService,
    private readonly createCheckout: CreateShoppingCheckoutService,
    private readonly getCheckout: GetShoppingCheckoutService,
    private readonly getByTransaction: GetShoppingByTransactionService,
    private readonly getProductHistory: GetShoppingProductHistoryService,
  ) {}

  @Get('trips/current')
  @Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER, UserRole.VIEWER)
  async currentTrip(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Query(MonthQueryPipe) query: MonthQuery,
  ) {
    const result = await this.getCurrentTrip.execute({
      workspaceId,
      monthKey: query.monthKey,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: {
        trip: ShoppingPresenter.tripToHTTP(result.value.trip),
        checkouts: result.value.checkouts.map((checkout) =>
          ShoppingPresenter.checkoutSummaryToHTTP(checkout),
        ),
        itemCount: result.value.itemCount,
        supermercadoBudget: result.value.supermercadoBudget,
      },
    };
  }

  @Get('products')
  @Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER, UserRole.VIEWER)
  async products(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Query(ProductsQueryPipe) query: ProductsQuery,
  ) {
    const result = await this.searchProducts.execute({
      workspaceId,
      q: query.q,
      limit: query.limit,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: result.value.map((product) =>
        ShoppingPresenter.productToHTTP(product),
      ),
    };
  }

  @Get('products/:id/history')
  @Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER, UserRole.VIEWER)
  async productHistory(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Param('id', IdParamPipe) productId: string,
    @Query(HistoryQueryPipe) query: HistoryQuery,
  ) {
    const result = await this.getProductHistory.execute({
      workspaceId,
      productId,
      limit: query.limit,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: result.value.map((entry) =>
        ShoppingPresenter.historyEntryToHTTP(entry),
      ),
    };
  }

  @Get('missing')
  @Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER, UserRole.VIEWER)
  async missing(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Query(MonthQueryPipe) query: MonthQuery,
  ) {
    const result = await this.getMissing.execute({
      workspaceId,
      monthKey: query.monthKey,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: {
        items: result.value.items.map((item) =>
          ShoppingPresenter.missingItemToHTTP(item),
        ),
        hasEnoughHistory: result.value.hasEnoughHistory,
      },
    };
  }

  @Post('missing/dismiss')
  @HttpCode(statusCode.OK)
  async dismiss(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Body(DismissPipe) body: DismissInput,
  ) {
    const result = await this.dismissMissing.execute({
      workspaceId,
      monthKey: body.monthKey,
      productId: body.productId,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return { data: result.value };
  }

  @Post('checkouts')
  @HttpCode(statusCode.CREATED)
  async checkout(
    @CurrentLoggedUser() { sub, workspaceId }: TokenPayloadSchema,
    @Body(CheckoutPipe) body: CheckoutInput,
  ) {
    const result = await this.createCheckout.execute({
      ...body,
      sub,
      workspaceId,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: ShoppingPresenter.checkoutDetailToHTTP(result.value),
    };
  }

  @Get('checkouts/:id')
  @Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER, UserRole.VIEWER)
  async checkoutDetail(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Param('id', IdParamPipe) checkoutId: string,
  ) {
    const result = await this.getCheckout.execute({
      workspaceId,
      checkoutId,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: ShoppingPresenter.checkoutDetailToHTTP(result.value),
    };
  }

  @Get('by-transaction/:transactionId')
  @Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER, UserRole.VIEWER)
  async byTransaction(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Param('transactionId', IdParamPipe) transactionId: string,
  ) {
    const result = await this.getByTransaction.execute({
      workspaceId,
      transactionId,
    });
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);

    return {
      data: {
        checkout: result.value.checkout
          ? ShoppingPresenter.checkoutDetailToHTTP(result.value.checkout)
          : null,
      },
    };
  }
}
