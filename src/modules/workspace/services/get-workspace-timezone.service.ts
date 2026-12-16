import { DEFAULT_TIMEZONE } from '@constants/timezone';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { Injectable, Logger } from '@nestjs/common';
import { errorClassOf } from '@shared/cache/error-class';
import { WorkspaceRepository } from '../repositories/contracts/WorkspaceRepository';

export const WORKSPACE_TIMEZONE_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_TIMEZONE_MEMO_ENTRIES = 500;

const workspaceTimezoneCacheKey = (workspaceId: string): string =>
  `workspace:timezone:${workspaceId}`;

@Injectable()
export class GetWorkspaceTimezoneService {
  private readonly logger = new Logger(GetWorkspaceTimezoneService.name);
  private readonly memo = new Map<string, string>();

  constructor(
    private readonly workspaceRepository: WorkspaceRepository,
    private readonly cache: CacheProvider,
  ) {}

  async execute(workspaceId: string): Promise<string> {
    const memoized = this.memo.get(workspaceId);
    if (memoized) return memoized;

    const key = workspaceTimezoneCacheKey(workspaceId);
    const cached = await this.readCached(key);
    if (cached) {
      this.remember(workspaceId, cached);
      return cached;
    }

    const stored = await this.workspaceRepository.findTimezoneById(workspaceId);
    if (!stored) return DEFAULT_TIMEZONE;

    this.remember(workspaceId, stored);
    await this.cache.set(key, stored, WORKSPACE_TIMEZONE_CACHE_TTL_SECONDS);

    return stored;
  }

  private remember(workspaceId: string, timezone: string): void {
    if (this.memo.has(workspaceId)) {
      this.memo.delete(workspaceId);
    } else if (this.memo.size >= MAX_TIMEZONE_MEMO_ENTRIES) {
      const oldest = this.memo.keys().next().value;
      if (oldest !== undefined) this.memo.delete(oldest);
    }
    this.memo.set(workspaceId, timezone);
  }

  private async readCached(key: string): Promise<string | null> {
    try {
      return await this.cache.get(key);
    } catch (error) {
      this.logger.error(
        `cache=error route=workspace key=${key} errorClass=${errorClassOf(error)}`,
      );
      return null;
    }
  }
}
