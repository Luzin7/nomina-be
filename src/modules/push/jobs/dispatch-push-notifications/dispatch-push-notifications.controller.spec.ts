import { DispatchPushNotificationsController } from '@modules/push/jobs/dispatch-push-notifications/dispatch-push-notifications.controller';
import { DispatchPushNotificationsService } from '@modules/push/jobs/dispatch-push-notifications/dispatch-push-notifications.service';
import {
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';

jest.mock('@infra/env', () => ({ env: { CRON_API_KEY: 'secret' } }));
describe('DispatchPushNotificationsController', () => {
  it('rejects an invalid cron key', async () => {
    const service = {
      execute: jest.fn(),
    } as unknown as DispatchPushNotificationsService;
    const controller = new DispatchPushNotificationsController(service);
    await expect(controller.handle('wrong')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
  it('returns 500 on total failure', async () => {
    const service = {
      execute: jest.fn().mockResolvedValue({ outcome: 'total-failure' }),
    } as unknown as DispatchPushNotificationsService;
    await expect(
      new DispatchPushNotificationsController(service).handle('secret'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
