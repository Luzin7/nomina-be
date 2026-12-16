import { RedisService } from '@infra/cache/redis/RedisService';
import { Logger } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { captureException, captureMessage } from '@sentry/nestjs';
import { randomUUID } from 'node:crypto';

const ALERT_THROTTLE_MS = 5 * 60_000;

const SLIDING_WINDOW_SCRIPT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local blockDuration = tonumber(ARGV[4])
local member = ARGV[5]

local blockPttl = redis.call('PTTL', blockKey)
if blockPttl > 0 then
  local hits = redis.call('ZCARD', hitsKey)
  local hitsPttl = redis.call('PTTL', hitsKey)
  if hitsPttl < 0 then hitsPttl = ttl end
  return { hits, math.ceil(hitsPttl / 1000), 1, math.ceil(blockPttl / 1000) }
end

local windowStart = now - ttl
redis.call('ZREMRANGEBYSCORE', hitsKey, 0, windowStart)
redis.call('ZADD', hitsKey, now, member)
redis.call('PEXPIRE', hitsKey, ttl)

local totalHits = redis.call('ZCARD', hitsKey)
local oldest = redis.call('ZRANGE', hitsKey, 0, 0, 'WITHSCORES')
local expiresInMs = ttl
if oldest[2] then
  expiresInMs = math.max(1, tonumber(oldest[2]) + ttl - now)
end

local isBlocked = 0
local timeToBlockExpire = 0
if totalHits > limit then
  isBlocked = 1
  if blockDuration > 0 then
    redis.call('SET', blockKey, '1', 'PX', blockDuration)
    timeToBlockExpire = math.ceil(blockDuration / 1000)
  else
    timeToBlockExpire = math.ceil(expiresInMs / 1000)
  end
end

return { totalHits, math.ceil(expiresInMs / 1000), isBlocked, timeToBlockExpire }
`;

export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private lastAlertedAt: number | undefined;

  constructor(
    private readonly redis: RedisService,
    private readonly fallback: ThrottlerStorage = new ThrottlerStorageService(),
  ) {}

  private reportFallback(throttlerName: string, error?: unknown): void {
    const now = Date.now();
    if (
      this.lastAlertedAt !== undefined &&
      now - this.lastAlertedAt < ALERT_THROTTLE_MS
    ) {
      return;
    }
    this.lastAlertedAt = now;

    if (error !== undefined) {
      captureException(error, {
        tags: {
          'throttler.name': throttlerName,
          'throttler.fallback': 'memory',
        },
      });
      return;
    }

    captureMessage(
      `Redis unavailable for throttling (${throttlerName}); falling back to in-memory storage`,
      {
        level: 'warning',
        tags: {
          'throttler.name': throttlerName,
          'throttler.fallback': 'memory',
        },
      },
    );
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    if (!this.redis.isEnabled) {
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }

    const client = this.redis.getClient();
    if (!client) {
      this.logger.warn(
        `Redis unavailable for throttling (${throttlerName}); falling back to memory`,
      );
      this.reportFallback(throttlerName);
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }

    const hitsKey = `throttle:${throttlerName}:${key}`;
    const blockKey = `throttle:block:${throttlerName}:${key}`;
    const now = Date.now();
    const member = `${now}:${randomUUID()}`;

    try {
      const raw = (await client.eval(
        SLIDING_WINDOW_SCRIPT,
        2,
        hitsKey,
        blockKey,
        now,
        ttl,
        limit,
        blockDuration,
        member,
      )) as [number, number, number, number];

      return {
        totalHits: Number(raw[0]),
        timeToExpire: Number(raw[1]),
        isBlocked: Number(raw[2]) === 1,
        timeToBlockExpire: Number(raw[3]),
      };
    } catch (error) {
      this.logger.warn(
        `Redis throttling failed (${throttlerName}); falling back to memory: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.reportFallback(throttlerName, error);
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
  }
}
