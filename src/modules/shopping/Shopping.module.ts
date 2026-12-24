import { RedisModule } from '@infra/cache/Redis.module';
import { DatabaseModule } from '@infra/databases/Database.module';
import { WorkspaceModule } from '@modules/workspace/Workspace.module';
import { Module } from '@nestjs/common';
import { DateModule } from '@providers/date/Date.module';
import { CreateShoppingCheckoutService } from './services/create-shopping-checkout.service';
import { DismissMissingShoppingProductService } from './services/dismiss-missing-shopping-product.service';
import { GetCurrentShoppingTripService } from './services/get-current-shopping-trip.service';
import { GetMissingShoppingProductsService } from './services/get-missing-shopping-products.service';
import { GetShoppingByTransactionService } from './services/get-shopping-by-transaction.service';
import { GetShoppingCheckoutService } from './services/get-shopping-checkout.service';
import { GetShoppingProductHistoryService } from './services/get-shopping-product-history.service';
import { SearchShoppingProductsService } from './services/search-shopping-products.service';
import { ShoppingController } from './shopping.controller';

@Module({
  imports: [DatabaseModule, RedisModule, WorkspaceModule, DateModule],
  controllers: [ShoppingController],
  providers: [
    GetCurrentShoppingTripService,
    SearchShoppingProductsService,
    GetMissingShoppingProductsService,
    DismissMissingShoppingProductService,
    CreateShoppingCheckoutService,
    GetShoppingCheckoutService,
    GetShoppingByTransactionService,
    GetShoppingProductHistoryService,
  ],
})
export class ShoppingModule {}
