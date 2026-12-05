import { env } from '@infra/env';
import { Injectable, Logger, OnModuleDestroy, Provider } from '@nestjs/common';
import { PostgresJsDatabase, drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { workerData } from 'node:worker_threads';
import * as schema from './schema';

const bigintSafeReplacer = (_key: string, value: unknown) =>
  typeof value === 'bigint' ? value.toString() : value;

export const DRIZZLE_TOKEN = Symbol('DRIZZLE_CONNECTION');

@Injectable()
export class DrizzleProvider implements OnModuleDestroy {
  private readonly logger = new Logger(DrizzleProvider.name);
  private readonly queryClient: postgres.Sql;
  readonly db: PostgresJsDatabase<typeof schema>;

  constructor() {
    const connectionString = env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is missing for Drizzle initialization');
    }

    this.queryClient = postgres(connectionString, {
      max: workerData?.nominaStatementWorker === true ? 1 : 10,
      idle_timeout: 240,
      fetch_types: false,
      connect_timeout: 10,
      connection: { TimeZone: 'UTC' },
      ssl: env.NODE_ENV === 'production' ? 'require' : false,
      debug: (_, query, params) => this.onQuery(String(query), params),
    });

    this.db = drizzle(this.queryClient, { schema, logger: false });
  }

  async onModuleDestroy(): Promise<void> {
    this.logger.log('Closing PostgreSQL connection pool…');
    await this.queryClient.end({ timeout: 5 });
    this.logger.log('PostgreSQL connection pool closed.');
  }

  private onQuery(query: string, params: unknown[]): void {
    if (env.NODE_ENV === 'dev') {
      const preview = query.length > 200 ? `${query.slice(0, 200)}…` : query;
      this.logger.debug(
        `query: ${preview} | params: ${JSON.stringify(params, bigintSafeReplacer)}`,
      );
    }
  }
}

export const DrizzleTokenProvider: Provider = {
  provide: DRIZZLE_TOKEN,
  useFactory: (provider: DrizzleProvider) => provider.db,
  inject: [DrizzleProvider],
};
