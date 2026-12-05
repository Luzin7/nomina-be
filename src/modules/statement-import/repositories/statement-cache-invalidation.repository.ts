export abstract class StatementCacheInvalidationRepository {
  abstract findPending(workspaceId: string, limit: number): Promise<string[]>;
  abstract findPendingWorkspaces(limit: number): Promise<string[]>;
  abstract acknowledge(workspaceId: string, batchIds: string[]): Promise<void>;
}
