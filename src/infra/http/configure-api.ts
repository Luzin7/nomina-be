import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json } from 'express';

const API_PREFIX = 'api';
const API_VERSION = '1';

export function configureApi(app: NestExpressApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: API_VERSION,
  });

  app
    .getHttpAdapter()
    .getInstance()
    .post(
      `/${API_PREFIX}/v${API_VERSION}/shopping/checkouts`,
      json({ limit: '512kb' }),
    );
}
