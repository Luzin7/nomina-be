export abstract class StatementRevisionRepository {
  abstract find(workspaceId: string): Promise<string | null>;
  abstract countModified(accountId: string, fileHash: string): Promise<number>;
}
