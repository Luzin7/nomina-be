import { ServiceUnavailableException } from '@nestjs/common';

export class PushServiceNotConfiguredError extends ServiceUnavailableException {
  constructor() {
    super('Notificações não estão configuradas.');
  }
}
