import { ConfigService } from '@nestjs/config';
import { LockHandle } from '../contracts/CacheProvider';

const EXPECTED_RELEASE_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

interface RedisClientUnderTest {
  status: string;
  on: jest.Mock;
  get: jest.Mock;
  set: jest.Mock;
  del: jest.Mock;
  eval: jest.Mock;
  exists: jest.Mock;
  ping: jest.Mock;
  scanStream: jest.Mock;
  pipeline: jest.Mock;
  multi: jest.Mock;
}

const mockClient: RedisClientUnderTest = {
  status: 'ready',
  on: jest.fn(),
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  eval: jest.fn(),
  exists: jest.fn(),
  ping: jest.fn(),
  scanStream: jest.fn(),
  pipeline: jest.fn(),
  multi: jest.fn(),
};

const mockRedisConstructor: jest.Mock = jest.fn(() => mockClient);
const mockCaptureException: jest.Mock = jest.fn();

jest.mock('@sentry/nestjs', () => ({
  captureException: mockCaptureException,
}));

jest.mock('ioredis', () => ({
  __esModule: true,
  default: mockRedisConstructor,
}));

// Keeps the spec hermetic: the developer's .env must not decide which client branch is built.
jest.mock('dotenv', () => ({ config: jest.fn() }));

type RedisServiceUnderTest = {
  isEnabled: boolean;
  getClient(): unknown;
  acquireLock(key: string, ttlSeconds?: number): Promise<LockHandle | null>;
  releaseLock(lock: LockHandle): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
  del(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
  delByPattern(pattern: string): Promise<number>;
  readCounter(
    key: string,
    initialValue: number,
    workspaceId?: string,
  ): Promise<number | null>;
  incrementCounter(key: string, initialValue: number): Promise<number | null>;
};

function loadRedisService(
  options: {
    enabled?: boolean;
    clientCreationFails?: boolean;
    useUrl?: boolean;
    guard?: { canReadCached(workspaceId: string): Promise<boolean> };
  } = {},
): RedisServiceUnderTest {
  const {
    enabled = true,
    clientCreationFails = false,
    useUrl = true,
  } = options;

  process.env.REDIS_ENABLED = String(enabled);
  delete process.env.REDIS_URL;
  if (useUrl) process.env.REDIS_URL = 'redis://127.0.0.1:6399';
  jest.resetModules();

  mockRedisConstructor.mockImplementation(() => {
    if (clientCreationFails) throw new Error('failed to create the client');

    return mockClient;
  });

  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh instance must re-read REDIS_ENABLED from the env
  const module = require('./RedisService') as {
    RedisService: new (config: ConfigService, guard?: unknown) => unknown;
  };

  return new module.RedisService(
    {} as ConfigService,
    options.guard,
  ) as RedisServiceUnderTest;
}

function loadRedisUnavailableError(): new (message: string) => Error {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- must come from the same module registry as the service
  const module = require('./errors/RedisUnavailableError') as {
    RedisUnavailableError: new (message: string) => Error;
  };

  return module.RedisUnavailableError;
}

function loadRedisReadFailedError(): new (
  key: string,
  cause?: unknown,
) => Error {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- must come from the same module registry as the service
  const module = require('./errors/RedisReadFailedError') as {
    RedisReadFailedError: new (key: string, cause?: unknown) => Error;
  };

  return module.RedisReadFailedError;
}

interface RedisOptionsUnderTest {
  commandTimeout?: number;
  connectTimeout?: number;
  enableOfflineQueue?: boolean;
  maxRetriesPerRequest?: number;
  retryStrategy?: unknown;
}

function ioredisOptions(
  callIndex: number,
  argumentIndex: number,
): RedisOptionsUnderTest {
  return mockRedisConstructor.mock.calls[callIndex][
    argumentIndex
  ] as RedisOptionsUnderTest;
}

function redisHandler(event: string): (...args: unknown[]) => void {
  const registration = mockClient.on.mock.calls.find(
    ([name]) => name === event,
  );
  if (!registration) throw new Error(`no ${event} handler registered`);

  return registration[1] as (...args: unknown[]) => void;
}

describe('RedisService', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    mockClient.status = 'ready';
    mockClient.get.mockResolvedValue(null);
    mockClient.set.mockResolvedValue('OK');
    mockClient.del.mockResolvedValue(1);
    mockClient.eval.mockResolvedValue(0);
    mockClient.exists.mockResolvedValue(0);
    mockClient.ping.mockResolvedValue('PONG');
  });

  afterEach(() => {
    process.env.REDIS_ENABLED = 'false';
    delete process.env.REDIS_URL;
  });

  it('returns null when the lock is held by another request', async () => {
    const service = loadRedisService();
    mockClient.set.mockResolvedValue(null);

    await expect(service.acquireLock('lock:day')).resolves.toBeNull();
  });

  it('stores a unique token as the lock value with the ttl', async () => {
    const service = loadRedisService();

    const lock = await service.acquireLock('lock:day');

    expect(lock).toEqual({ key: 'lock:day', token: expect.any(String) });
    expect(lock?.token.length).toBeGreaterThan(0);
    expect(mockClient.set).toHaveBeenCalledWith(
      'lock:day',
      lock?.token,
      'EX',
      30,
      'NX',
    );
  });

  it('rejects reads with RedisReadFailedError as cause when the client cannot be created', async () => {
    const service = loadRedisService({ clientCreationFails: true });
    const RedisReadFailedError = loadRedisReadFailedError();
    const RedisUnavailableError = loadRedisUnavailableError();

    expect(service.isEnabled).toBe(true);

    const error = await service.get('key').catch((reason) => reason);

    expect(error).toBeInstanceOf(RedisReadFailedError);
    expect((error as { cause?: unknown }).cause).toBeInstanceOf(
      RedisUnavailableError,
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('rejects reads with RedisReadFailedError when the connection was lost', async () => {
    const service = loadRedisService();
    const RedisReadFailedError = loadRedisReadFailedError();
    const RedisUnavailableError = loadRedisUnavailableError();
    mockClient.status = 'reconnecting';
    redisHandler('error')(new Error('connection reset'));

    const error = await service.get('key').catch((reason) => reason);

    expect(error).toBeInstanceOf(RedisReadFailedError);
    expect((error as { cause?: unknown }).cause).toBeInstanceOf(
      RedisUnavailableError,
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('returns null from reads when redis is intentionally disabled', async () => {
    const service = loadRedisService({ enabled: false });

    await expect(service.get('key')).resolves.toBeNull();
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('keeps writes fail-open while redis is enabled but unavailable', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    expect(service.isEnabled).toBe(true);

    await expect(service.set('key', 'value')).resolves.toBe(false);
    await expect(service.del('key')).resolves.toBe(false);
    await expect(service.exists('key')).resolves.toBe(false);
    await expect(service.delByPattern('key:*')).resolves.toBe(0);
  });

  it('rejects reads with RedisReadFailedError when GET fails', async () => {
    const service = loadRedisService();
    const RedisReadFailedError = loadRedisReadFailedError();
    mockClient.get.mockRejectedValue(new Error('connection reset'));

    const error = await service.get('key').catch((reason) => reason);

    expect(error).toBeInstanceOf(RedisReadFailedError);
    expect((error as Error).message).toBe('Redis GET failed for key key');
  });

  it('does not throw on release while redis is enabled but unavailable', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    await expect(
      service.releaseLock({ key: 'lock:day', token: 'token-a' }),
    ).resolves.toBe(false);
  });

  it('rejects acquireLock when SET NX fails', async () => {
    const service = loadRedisService();
    mockClient.set.mockRejectedValue(new Error('connection reset'));

    await expect(service.acquireLock('lock:day')).rejects.toThrow();
  });

  it('throws RedisUnavailableError when SET NX fails', async () => {
    const service = loadRedisService();
    const RedisUnavailableError = loadRedisUnavailableError();
    mockClient.set.mockRejectedValue(new Error('connection reset'));

    const error = await service.acquireLock('lock:day').catch((e) => e);

    expect(error).toBeInstanceOf(RedisUnavailableError);
  });

  it('rejects acquireLock when the client cannot be created', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    expect(service.getClient()).toBeNull();

    await expect(service.acquireLock('lock:day')).rejects.toThrow();
  });

  it('throws RedisUnavailableError when the client cannot be created', async () => {
    const service = loadRedisService({ clientCreationFails: true });
    const RedisUnavailableError = loadRedisUnavailableError();

    const error = await service.acquireLock('lock:day').catch((e) => e);

    expect(error).toBeInstanceOf(RedisUnavailableError);
  });

  it('configures a command timeout on the ioredis client', () => {
    loadRedisService();

    const options = mockRedisConstructor.mock.calls[0][1] as {
      commandTimeout?: number;
    };

    expect(options.commandTimeout).toBeGreaterThan(0);
  });

  it('reports redis as disabled and still hands out a lock handle', async () => {
    const service = loadRedisService({ enabled: false });

    expect(service.isEnabled).toBe(false);
    expect(service.getClient()).toBeNull();

    await expect(service.acquireLock('lock:day')).resolves.toEqual({
      key: 'lock:day',
      token: expect.any(String),
    });
  });

  it('acquires the lock again after a transient redis error', async () => {
    const service = loadRedisService();
    const RedisUnavailableError = loadRedisUnavailableError();
    const onError = redisHandler('error');
    const onReady = redisHandler('ready');

    mockClient.status = 'reconnecting';
    onError(new Error('connection reset'));

    expect(service.getClient()).toBeNull();

    const error = await service.acquireLock('lock:day').catch((e) => e);
    expect(error).toBeInstanceOf(RedisUnavailableError);

    mockClient.status = 'ready';
    onReady();

    expect(service.getClient()).toBe(mockClient);
    await expect(service.acquireLock('lock:day')).resolves.toMatchObject({
      key: 'lock:day',
    });
  });

  it('keeps acquiring the lock when an error arrives on a healthy connection', async () => {
    const service = loadRedisService();
    const onError = redisHandler('error');

    onError(new Error('non-fatal protocol error'));

    expect(service.getClient()).toBe(mockClient);
    await expect(service.acquireLock('lock:day')).resolves.toMatchObject({
      key: 'lock:day',
    });
  });

  it('applies the same ioredis options on the host and port branch', () => {
    loadRedisService();
    const urlOptions = ioredisOptions(0, 1);

    loadRedisService({ useUrl: false });
    const hostOptions = ioredisOptions(1, 0);

    expect(hostOptions.commandTimeout).toBe(urlOptions.commandTimeout);
    expect(hostOptions.connectTimeout).toBe(urlOptions.connectTimeout);
    expect(hostOptions.maxRetriesPerRequest).toBe(
      urlOptions.maxRetriesPerRequest,
    );
    expect(hostOptions.enableOfflineQueue).toBe(false);
    expect(hostOptions.enableOfflineQueue).toBe(urlOptions.enableOfflineQueue);
    expect(hostOptions.retryStrategy).toEqual(expect.any(Function));
  });

  describe('lock ownership', () => {
    const store = new Map<string, string>();

    function useLockStore(): void {
      mockClient.set.mockImplementation(
        async (key: string, value: string, ...flags: string[]) => {
          if (flags.includes('NX') && store.has(key)) return null;

          store.set(key, value);
          return 'OK';
        },
      );

      mockClient.eval.mockImplementation(
        async (script: string, _keys: number, key: string, token: string) => {
          if (script !== EXPECTED_RELEASE_SCRIPT) return -1;
          if (store.get(key) !== token) return 0;

          store.delete(key);
          return 1;
        },
      );
    }

    beforeEach(() => {
      store.clear();
      useLockStore();
    });

    async function acquireRequiredLock(
      service: RedisServiceUnderTest,
      key: string,
    ): Promise<LockHandle> {
      const lock = await service.acquireLock(key);
      if (!lock) throw new Error(`lock ${key} was not acquired`);

      return lock;
    }

    it('rejects a duplicate request while the lock is held', async () => {
      const service = loadRedisService();

      const first = await service.acquireLock('lock:day');
      const second = await service.acquireLock('lock:day');

      expect(first).not.toBeNull();
      expect(second).toBeNull();
    });

    it('releases the lock it acquired and lets the key be taken again', async () => {
      const service = loadRedisService();
      const lock = await acquireRequiredLock(service, 'lock:day');

      await expect(service.releaseLock(lock)).resolves.toBe(true);
      await expect(service.acquireLock('lock:day')).resolves.toMatchObject({
        key: 'lock:day',
      });
    });

    it('releases atomically with EVAL instead of an unconditional DEL', async () => {
      const service = loadRedisService();
      const lock = await acquireRequiredLock(service, 'lock:day');

      await service.releaseLock(lock);

      expect(mockClient.eval).toHaveBeenCalledWith(
        EXPECTED_RELEASE_SCRIPT,
        1,
        'lock:day',
        lock.token,
      );
      expect(mockClient.del).not.toHaveBeenCalled();
    });

    it('does not delete the lock when the acquiring token has expired', async () => {
      const service = loadRedisService();
      const staleLock = await acquireRequiredLock(service, 'lock:day');

      store.clear();
      const currentLock = await acquireRequiredLock(service, 'lock:day');
      expect(currentLock.token).not.toEqual(staleLock.token);

      await expect(service.releaseLock(staleLock)).resolves.toBe(false);
      expect(store.get('lock:day')).toBe(currentLock.token);
      expect(mockClient.del).not.toHaveBeenCalled();
    });

    it('still releases the lock for the current holder after a stale release', async () => {
      const service = loadRedisService();
      const staleLock = await acquireRequiredLock(service, 'lock:day');

      store.clear();
      const currentLock = await acquireRequiredLock(service, 'lock:day');

      await service.releaseLock(staleLock);

      await expect(service.releaseLock(currentLock)).resolves.toBe(true);
      expect(store.has('lock:day')).toBe(false);
    });
  });
});

describe('RedisService delByPattern failures', () => {
  const PATTERN = 'report:*:ws-1:*';

  function makePipeline(execResult: unknown) {
    const pipeline = {
      unlink: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(execResult),
    };
    mockClient.pipeline.mockReturnValue(pipeline);
    return pipeline;
  }

  function makeKeyStream(batches: string[][]) {
    mockClient.scanStream.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        for (const keys of batches) yield keys;
      },
    });
  }

  beforeEach(() => {
    mockCaptureException.mockClear();
    mockClient.scanStream.mockReset();
    mockClient.pipeline.mockReset();
  });

  it('reports a SCAN failure with the pattern and returns zero', async () => {
    const scanError = new Error('scan failed');
    mockClient.scanStream.mockReturnValue({
      // eslint-disable-next-line require-yield
      async *[Symbol.asyncIterator]() {
        throw scanError;
      },
    });
    const service = loadRedisService();

    await expect(service.delByPattern(PATTERN)).resolves.toBe(0);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(scanError, {
      tags: { 'cache.pattern': PATTERN },
    });
  });

  it('reports per-command pipeline errors and counts only the keys removed', async () => {
    const unlinkError = new Error('unlink failed');
    makeKeyStream([['k1', 'k2']]);
    makePipeline([
      [null, 1],
      [unlinkError, null],
    ]);
    const service = loadRedisService();

    await expect(service.delByPattern(PATTERN)).resolves.toBe(1);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(unlinkError, {
      tags: { 'cache.pattern': PATTERN },
      extra: { failedKeys: 1 },
    });
  });

  it('reports one aggregated event per call however many keys fail', async () => {
    makeKeyStream([['k1', 'k2', 'k3']]);
    makePipeline([
      [new Error('first'), null],
      [new Error('second'), null],
      [null, 1],
    ]);
    const service = loadRedisService();

    await expect(service.delByPattern(PATTERN)).resolves.toBe(1);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { 'cache.pattern': PATTERN },
      extra: { failedKeys: 2 },
    });
  });

  it('reports when the client is unavailable on an enabled instance', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    await expect(service.delByPattern(PATTERN)).resolves.toBe(0);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { 'cache.pattern': PATTERN },
    });
  });

  it('stays silent when redis is intentionally disabled', async () => {
    const service = loadRedisService({ enabled: false });

    await expect(service.delByPattern(PATTERN)).resolves.toBe(0);
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it('does not report when every key is removed', async () => {
    makeKeyStream([['k1', 'k2']]);
    makePipeline([
      [null, 1],
      [null, 1],
    ]);
    const service = loadRedisService();

    await expect(service.delByPattern(PATTERN)).resolves.toBe(2);
    expect(mockCaptureException).not.toHaveBeenCalled();
  });
});

describe('RedisService counters', () => {
  const KEY = 'cache-gen:report:ws-1';
  const INITIAL = 1700000000000;

  function makeMulti(execResult: unknown) {
    const transaction = {
      set: jest.fn().mockReturnThis(),
      get: jest.fn().mockReturnThis(),
      incr: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(execResult),
    };
    mockClient.multi.mockReturnValue(transaction);
    return transaction;
  }

  beforeEach(() => {
    mockCaptureException.mockClear();
    mockClient.multi.mockReset();
  });

  it('does not read a cached generation while an import is pending', async () => {
    const guard = { canReadCached: jest.fn().mockResolvedValue(false) };
    const service = loadRedisService({ guard });
    await expect(service.readCounter(KEY, INITIAL, 'ws-1')).resolves.toBe(-1);
    expect(guard.canReadCached).toHaveBeenCalledWith('ws-1');
    expect(mockClient.multi).not.toHaveBeenCalled();
  });

  it('bypasses cached generation if the safety guard is unavailable', async () => {
    const service = loadRedisService();
    await expect(service.readCounter(KEY, INITIAL, 'ws-1')).resolves.toBe(-1);
    expect(mockClient.multi).not.toHaveBeenCalled();
  });

  it('reads the generation when the workspace has no pending import', async () => {
    const transaction = makeMulti([
      [null, 'OK'],
      [null, String(INITIAL)],
    ]);
    const guard = { canReadCached: jest.fn().mockResolvedValue(true) };
    const service = loadRedisService({ guard });
    await expect(service.readCounter(KEY, INITIAL, 'ws-1')).resolves.toBe(
      INITIAL,
    );
    expect(transaction.exec).toHaveBeenCalledTimes(1);
  });

  it('reads a counter with SET NX then GET in one transaction', async () => {
    const transaction = makeMulti([
      [null, 'OK'],
      [null, String(INITIAL)],
    ]);
    const service = loadRedisService();

    await expect(service.readCounter(KEY, INITIAL)).resolves.toBe(INITIAL);
    expect(transaction.set).toHaveBeenCalledWith(KEY, INITIAL, 'NX');
    expect(transaction.get).toHaveBeenCalledWith(KEY);
    expect(transaction.incr).not.toHaveBeenCalled();
    expect(transaction.exec).toHaveBeenCalledTimes(1);
  });

  it('increments a counter with SET NX then INCR in one transaction', async () => {
    const transaction = makeMulti([
      [null, null],
      [null, INITIAL + 1],
    ]);
    const service = loadRedisService();

    await expect(service.incrementCounter(KEY, INITIAL)).resolves.toBe(
      INITIAL + 1,
    );
    expect(transaction.set).toHaveBeenCalledWith(KEY, INITIAL, 'NX');
    expect(transaction.incr).toHaveBeenCalledWith(KEY);
    expect(transaction.get).not.toHaveBeenCalled();
  });

  it('reports once and returns null when EXEC returns null', async () => {
    makeMulti(null);
    const service = loadRedisService();

    await expect(service.readCounter(KEY, INITIAL)).resolves.toBeNull();
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { 'cache.op': 'readCounter', 'cache.key': KEY },
    });
  });

  it('reports once and returns null on a per-command error', async () => {
    const commandError = new Error('WRONGTYPE');
    makeMulti([
      [null, null],
      [commandError, null],
    ]);
    const service = loadRedisService();

    await expect(service.incrementCounter(KEY, INITIAL)).resolves.toBeNull();
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(commandError, {
      tags: { 'cache.op': 'incrementCounter', 'cache.key': KEY },
    });
  });

  it('reports once and returns null when EXEC rejects', async () => {
    const execError = new Error('connection reset');
    const transaction = makeMulti(null);
    transaction.exec.mockRejectedValue(execError);
    const service = loadRedisService();

    await expect(service.incrementCounter(KEY, INITIAL)).resolves.toBeNull();
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(execError, {
      tags: { 'cache.op': 'incrementCounter', 'cache.key': KEY },
    });
  });

  it('reports once and returns null when the client is unavailable', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    await expect(service.readCounter(KEY, INITIAL)).resolves.toBeNull();
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { 'cache.op': 'readCounter', 'cache.key': KEY },
    });
  });

  it('stays silent and returns null when redis is intentionally disabled', async () => {
    const service = loadRedisService({ enabled: false });

    await expect(service.readCounter(KEY, INITIAL)).resolves.toBeNull();
    await expect(service.incrementCounter(KEY, INITIAL)).resolves.toBeNull();
    expect(mockCaptureException).not.toHaveBeenCalled();
  });
});

describe('RedisService unavailable reporting throttle', () => {
  const THROTTLE_MS = 60_000;
  let nowSpy: jest.SpyInstance;

  beforeEach(() => {
    mockCaptureException.mockClear();
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  });

  afterEach(() => nowSpy.mockRestore());

  it('sends one event per operation within the window', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    await service.readCounter('k1', 1);
    await service.readCounter('k2', 1);
    await service.readCounter('k3', 1);

    expect(mockCaptureException).toHaveBeenCalledTimes(1);
  });

  it('sends again once the window has passed', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    await service.readCounter('k1', 1);
    nowSpy.mockReturnValue(1_000_000 + THROTTLE_MS);
    await service.readCounter('k1', 1);

    expect(mockCaptureException).toHaveBeenCalledTimes(2);
  });

  it('throttles each operation independently', async () => {
    const service = loadRedisService({ clientCreationFails: true });

    await service.readCounter('k1', 1);
    await service.incrementCounter('k1', 1);
    await service.delByPattern('report:*');
    await service.delByPattern('report:other:*');

    expect(mockCaptureException).toHaveBeenCalledTimes(3);
  });

  describe('command failures', () => {
    function makeRejectingMulti() {
      mockClient.multi.mockReturnValue({
        set: jest.fn().mockReturnThis(),
        incr: jest.fn().mockReturnThis(),
        exec: jest.fn().mockRejectedValue(new Error('command timed out')),
      });
    }

    function makeFailingScan() {
      mockClient.scanStream.mockReturnValue({
        // eslint-disable-next-line require-yield
        async *[Symbol.asyncIterator]() {
          throw new Error('scan timed out');
        },
      });
    }

    it('sends one counter failure event per window', async () => {
      makeRejectingMulti();
      const service = loadRedisService();

      await service.incrementCounter('k1', 1);
      await service.incrementCounter('k2', 1);
      nowSpy.mockReturnValue(1_000_000 + THROTTLE_MS);
      await service.incrementCounter('k3', 1);

      expect(mockCaptureException).toHaveBeenCalledTimes(2);
    });

    it('sends one delByPattern failure event per window', async () => {
      makeFailingScan();
      const service = loadRedisService();

      await service.delByPattern('report:*:ws-1:*');
      await service.delByPattern('report:*:ws-2:*');
      nowSpy.mockReturnValue(1_000_000 + THROTTLE_MS);
      await service.delByPattern('report:*:ws-3:*');

      expect(mockCaptureException).toHaveBeenCalledTimes(2);
    });
  });
});
