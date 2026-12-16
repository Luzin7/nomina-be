import { Logger } from '@nestjs/common';
import { RedisReadFailedError } from '@infra/cache/redis/errors/RedisReadFailedError';
import { RedisUnavailableError } from '@infra/cache/redis/errors/RedisUnavailableError';
import { left, right } from '@shared/core/errors/Either';
import { readThrough } from './read-through';
import { InMemoryCacheProvider } from './test-helpers/in-memory-cache';

describe('readThrough', () => {
  let cache: InMemoryCacheProvider;

  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    cache = new InMemoryCacheProvider();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  const missPattern = (key: string, outcome: string, cache = 'miss') =>
    new RegExp(
      `^read-through miss key=${key} cache=${cache} outcome=${outcome} elapsedMs=\\d+ elu=\\d\\.\\d{2}$`,
    );

  it('logs one line on a miss whose load succeeds', async () => {
    await readThrough({
      cache,
      key: 'k',
      ttlSeconds: 900,
      load: async () => right({ ok: true }),
    });

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).toMatch(missPattern('k', 'ok'));
  });

  it('logs one line on a miss whose load returns left', async () => {
    await readThrough({
      cache,
      key: 'k',
      ttlSeconds: 900,
      load: async () => left(new Error('failed')),
    });

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).toMatch(missPattern('k', 'left'));
  });

  it('logs one line on a miss whose load throws and rethrows', async () => {
    await expect(
      readThrough({
        cache,
        key: 'k',
        ttlSeconds: 900,
        load: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).toMatch(missPattern('k', 'error'));
  });

  it('logs nothing on a hit', async () => {
    await cache.set('k', JSON.stringify({ ok: true }), 900);
    const load = jest.fn(async () => right({ ok: true }));

    await readThrough({ cache, key: 'k', ttlSeconds: 900, load });

    expect(load).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('stores with the default ttl when ttlFor is absent', async () => {
    await readThrough({
      cache,
      key: 'k',
      ttlSeconds: 900,
      load: async () => right({ degraded: true }),
    });

    expect(cache.ttls.get('k')).toBe(900);
  });

  it('logs one cache=error line and loads from the database when an enabled redis lost the connection', async () => {
    jest
      .spyOn(cache, 'get')
      .mockRejectedValue(
        new RedisReadFailedError(
          'k',
          new RedisUnavailableError('Redis client is not available for GET'),
        ),
      );
    const load = jest.fn(async () => right({ ok: true }));

    await expect(
      readThrough({ cache, key: 'k', ttlSeconds: 900, load }),
    ).resolves.toEqual(right({ ok: true }));

    expect(load).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0][0]).toMatch(missPattern('k', 'ok', 'error'));
  });

  it('stores with the ttl returned by ttlFor for the loaded value', async () => {
    await readThrough({
      cache,
      key: 'k',
      ttlSeconds: 900,
      load: async () => right({ degraded: true }),
      ttlFor: ({ degraded }) => (degraded ? 60 : 900),
    });

    expect(cache.ttls.get('k')).toBe(60);
  });

  it('coalesces concurrent misses for the same key and does not cache rejected loads', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load = jest.fn(async () => {
      await gate;
      return right({ count: 42 });
    });

    const first = readThrough({
      cache,
      key: 'stampede-k',
      ttlSeconds: 900,
      load,
    });
    const second = readThrough({
      cache,
      key: 'stampede-k',
      ttlSeconds: 900,
      load,
    });
    release();

    const [r1, r2] = await Promise.all([first, second]);
    expect(r1).toEqual(right({ count: 42 }));
    expect(r2).toEqual(right({ count: 42 }));
    expect(load).toHaveBeenCalledTimes(1);

    const failingLoad = jest
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce(right({ recovered: true }));

    await expect(
      readThrough({
        cache,
        key: 'reject-k',
        ttlSeconds: 900,
        load: failingLoad,
      }),
    ).rejects.toThrow('db down');
    await expect(
      readThrough({
        cache,
        key: 'reject-k',
        ttlSeconds: 900,
        load: failingLoad,
      }),
    ).resolves.toEqual(right({ recovered: true }));
    expect(failingLoad).toHaveBeenCalledTimes(2);
  });
});
