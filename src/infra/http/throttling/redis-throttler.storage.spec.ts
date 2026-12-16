import { RedisService } from '@infra/cache/redis/RedisService';
import { Logger } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { captureException, captureMessage } from '@sentry/nestjs';
import { RedisThrottlerStorage } from './redis-throttler.storage';

jest.mock('@sentry/nestjs', () => ({
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

describe('RedisThrottlerStorage', () => {
  const fallbackRecord = {
    totalHits: 1,
    timeToExpire: 60,
    isBlocked: false,
    timeToBlockExpire: 0,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function makeFallback(): jest.Mocked<ThrottlerStorage> {
    return {
      increment: jest.fn().mockResolvedValue(fallbackRecord),
    };
  }

  it('delegates directly to fallback when Redis is disabled', async () => {
    const fallback = makeFallback();
    const redis = {
      isEnabled: false,
      getClient: jest.fn(),
    } as unknown as RedisService;
    const storage = new RedisThrottlerStorage(redis, fallback);

    const result = await storage.increment('user:abc', 60_000, 30, 0, 'user');

    expect(result).toEqual(fallbackRecord);
    expect(fallback.increment).toHaveBeenCalledWith(
      'user:abc',
      60_000,
      30,
      0,
      'user',
    );
    expect(redis.getClient).not.toHaveBeenCalled();
  });

  it('uses Redis sliding window eval and maps hits and lockout record', async () => {
    const fallback = makeFallback();
    const evalMock = jest
      .fn()
      .mockResolvedValueOnce([1, 60, 0, 0])
      .mockResolvedValueOnce([31, 45, 1, 120]);
    const redis = {
      isEnabled: true,
      getClient: jest.fn().mockReturnValue({ eval: evalMock }),
    } as unknown as RedisService;
    const storage = new RedisThrottlerStorage(redis, fallback);

    const first = await storage.increment(
      'user:abc',
      60_000,
      30,
      120_000,
      'user',
    );
    expect(first).toEqual({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(evalMock).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'throttle:user:user:abc',
      'throttle:block:user:user:abc',
      expect.any(Number),
      60_000,
      30,
      120_000,
      expect.any(String),
    );

    const blocked = await storage.increment(
      'user:abc',
      60_000,
      30,
      120_000,
      'user',
    );
    expect(blocked).toEqual({
      totalHits: 31,
      timeToExpire: 45,
      isBlocked: true,
      timeToBlockExpire: 120,
    });
    expect(fallback.increment).not.toHaveBeenCalled();
  });

  it('falls back to in-memory storage when Redis client is unavailable and alerts Sentry', async () => {
    const fallback = makeFallback();
    const redis = {
      isEnabled: true,
      getClient: jest.fn().mockReturnValue(null),
    } as unknown as RedisService;
    const storage = new RedisThrottlerStorage(redis, fallback);

    const result = await storage.increment('user:abc', 60_000, 30, 0, 'user');

    expect(result).toEqual(fallbackRecord);
    expect(fallback.increment).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith(
      expect.stringMatching(/Redis unavailable for throttling/i),
      {
        level: 'warning',
        tags: { 'throttler.name': 'user', 'throttler.fallback': 'memory' },
      },
    );
    expect(captureException).not.toHaveBeenCalled();
  });

  it('falls back to in-memory storage when Redis eval throws and throttles Sentry alerts to once per 5 minutes', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      const fallback = makeFallback();
      const redisError = new Error('connection reset');
      const redis = {
        isEnabled: true,
        getClient: jest.fn().mockReturnValue({
          eval: jest.fn().mockRejectedValue(redisError),
        }),
      } as unknown as RedisService;
      const storage = new RedisThrottlerStorage(redis, fallback);

      const first = await storage.increment('user:abc', 60_000, 30, 0, 'user');
      const second = await storage.increment('user:abc', 60_000, 30, 0, 'user');

      expect(first).toEqual(fallbackRecord);
      expect(second).toEqual(fallbackRecord);
      expect(fallback.increment).toHaveBeenCalledTimes(2);
      expect(captureException).toHaveBeenCalledTimes(1);
      expect(captureException).toHaveBeenCalledWith(redisError, {
        tags: { 'throttler.name': 'user', 'throttler.fallback': 'memory' },
      });

      nowSpy.mockReturnValue(1_000_000 + 5 * 60_000);
      await storage.increment('user:abc', 60_000, 30, 0, 'user');
      expect(captureException).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
