import { UserRole } from '@constants/enums';
import { RATE_LIMITS } from '@constants/rateLimits';
import { LimitByUser } from '@infra/http/throttling/decorators';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import {
  SuggestCategoriesPipe,
  type SuggestCategoriesRequest,
} from '@modules/transaction/features/suggest-categories/suggest-categories.dto';
import { ResolveCategorySuggestionService } from '@modules/transaction/services/resolve-category-suggestion.service';
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

@UseGuards(RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
@Controller('transaction')
export class SuggestCategoriesController {
  constructor(private readonly service: ResolveCategorySuggestionService) {}

  @Post('suggest-categories')
  @LimitByUser(RATE_LIMITS.userRoute.expensiveRead)
  @HttpCode(200)
  async handle(
    @CurrentLoggedUser() { workspaceId }: TokenPayloadSchema,
    @Body(SuggestCategoriesPipe) body: SuggestCategoriesRequest,
  ) {
    const result = await this.service.execute(workspaceId, body.items);
    if (result.isLeft()) return ErrorPresenter.toHTTP(result.value);
    return { data: result.value.map((item, index) => ({ index, ...item })) };
  }
}
