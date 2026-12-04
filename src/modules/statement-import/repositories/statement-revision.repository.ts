export abstract class StatementRevisionRepository {
  abstract find(workspaceId: string): Promise<string | null>;
}
