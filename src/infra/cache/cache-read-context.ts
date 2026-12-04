import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

@Injectable()
export class CacheReadContext {
  private readonly storage = new AsyncLocalStorage<
    Map<string, Promise<boolean>>
  >();

  run<T>(action: () => T): T {
    return this.storage.run(new Map(), action);
  }

  async deduplicate(
    workspaceId: string,
    check: () => Promise<boolean>,
  ): Promise<boolean> {
    const checks = this.storage.getStore();
    if (!checks) return check();
    const existing = checks.get(workspaceId);
    if (existing) return existing;
    const pending = check();
    checks.set(workspaceId, pending);
    try {
      return await pending;
    } finally {
      if (checks.get(workspaceId) === pending) checks.delete(workspaceId);
    }
  }
}
