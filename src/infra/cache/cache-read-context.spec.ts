import { CacheReadContext } from './cache-read-context';

describe('cache read request context', () => {
  it('shares only simultaneous checks for the same workspace in one request', async () => {
    const context = new CacheReadContext();
    const check = jest.fn(async () => true);
    await context.run(() =>
      Promise.all([
        context.deduplicate('a', check),
        context.deduplicate('a', check),
        context.deduplicate('b', check),
      ]),
    );
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('does not reuse results after a check settles or between requests', async () => {
    const context = new CacheReadContext();
    const check = jest.fn(async () => true);
    await context.run(async () => {
      await context.deduplicate('a', check);
      await context.deduplicate('a', check);
    });
    await Promise.all([
      context.run(() => context.deduplicate('a', check)),
      context.run(() => context.deduplicate('a', check)),
    ]);
    expect(check).toHaveBeenCalledTimes(4);
  });
});
