import { GetStatementRevisionController } from './get-statement-revision.controller';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

describe('GetStatementRevisionController', () => {
  it('returns only the authenticated workspace revision', async () => {
    const repository: StatementRevisionRepository = {
      find: jest.fn().mockResolvedValue('revision-a'),
      countModified: jest.fn(),
    };
    const controller = new GetStatementRevisionController(repository);
    const user = { workspaceId: 'workspace-a' } as TokenPayloadSchema;
    await expect(controller.handle(user)).resolves.toEqual({
      data: { workspaceId: 'workspace-a', revision: 'revision-a' },
    });
    expect(repository.find).toHaveBeenCalledWith('workspace-a');
  });
});
