import { UserRole } from '@constants/enums';
import {
  DeleteSubscriptionPipe,
  type SubscriptionInput,
  SubscriptionPipe,
} from '@modules/push/features/subscriptions/push-subscription.dto';
import {
  type PushPreferencesInput,
  PushPreferencesPipe,
} from '@modules/push/features/preferences/push-preferences.dto';
import { PushService } from '@modules/push/push.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentLoggedUser } from '@providers/auth/decorators/CurrentLoggedUser.decorator';
import { Roles } from '@providers/auth/decorators/Roles.decorator';
import { RolesGuard } from '@providers/auth/guards/Roles.guard';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

@UseGuards(RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN, UserRole.USER)
@Controller('push')
export class PushController {
  constructor(private readonly service: PushService) {}
  @Get('public-key') publicKey() {
    return { data: this.service.publicKey() };
  }

  @Post('subscriptions') async subscribe(
    @CurrentLoggedUser() user: TokenPayloadSchema,
    @Body(SubscriptionPipe) input: SubscriptionInput,
  ) {
    await this.service.subscribe(user.sub, user.workspaceId, input);
    return { data: { ok: true } };
  }

  @Delete('subscriptions') @HttpCode(204) async remove(
    @CurrentLoggedUser() user: TokenPayloadSchema,
    @Body(DeleteSubscriptionPipe) input: { endpoint: string },
  ) {
    await this.service.remove(user.sub, input.endpoint);
  }

  @Get('preferences') async preferences(
    @CurrentLoggedUser() user: TokenPayloadSchema,
  ) {
    return { data: await this.service.getPreferences(user.sub) };
  }

  @Patch('preferences') async update(
    @CurrentLoggedUser() user: TokenPayloadSchema,
    @Body(PushPreferencesPipe) input: PushPreferencesInput,
  ) {
    return {
      data: await this.service.updatePreferences(
        user.sub,
        user.workspaceId,
        input,
      ),
    };
  }
}
