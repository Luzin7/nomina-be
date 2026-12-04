import { CallHandler, ExecutionContext } from '@nestjs/common';
import { defer, from, lastValueFrom } from 'rxjs';
import { CacheReadContext } from './cache-read-context';
import { CacheReadContextInterceptor } from './cache-read-context.interceptor';

describe('cache read context interceptor', () => {
  it('keeps simultaneous checks in the same request context', async () => {
    const context = new CacheReadContext();
    const interceptor = new CacheReadContextInterceptor(context);
    const check = jest.fn(async () => true);
    const next = {
      handle: () =>
        defer(() =>
          from(
            Promise.all([
              context.deduplicate('ws', check),
              context.deduplicate('ws', check),
            ]),
          ),
        ),
    } as CallHandler;
    await lastValueFrom(interceptor.intercept({} as ExecutionContext, next));
    expect(check).toHaveBeenCalledTimes(1);
  });
});
