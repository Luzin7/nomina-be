import { UserRole } from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { Workspace } from '@modules/workspace/entities/Workspace';
import { WorkspaceUser } from '@modules/workspace/entities/WorkspaceUser';
import { WorkspaceRepositoryImplementation } from './workspace.repository';

describe('WorkspaceRepositoryImplementation.createWithOwnerAndAccount', () => {
  it('sets timeouts and locks the user row FOR UPDATE before clearing isDefault', async () => {
    const order: string[] = [];
    const tx = {
      execute: jest.fn(async () => {
        order.push('execute');
      }),
      select: jest.fn(() => ({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            for: jest.fn(async (mode: string) => {
              order.push(`select:${mode}`);
              return [{ id: 'user-1' }];
            }),
          }),
        }),
      })),
      update: jest.fn(() => ({
        set: jest.fn(() => ({
          where: jest.fn(async () => {
            order.push('update:clear-default');
          }),
        })),
      })),
      insert: jest.fn(() => ({
        values: jest.fn(() => {
          order.push('insert');
          return {
            onConflictDoNothing: jest.fn().mockResolvedValue(undefined),
          };
        }),
      })),
    };
    const db = {
      transaction: jest.fn(async (cb: (client: unknown) => Promise<void>) =>
        cb(tx),
      ),
    };
    const repository = new WorkspaceRepositoryImplementation({
      db,
    } as unknown as DrizzleService);

    const workspace = Workspace.create({ name: 'New WS' }, 'ws-new');
    if (workspace.isLeft()) throw workspace.value;
    const owner = WorkspaceUser.create(
      {
        workspaceId: 'ws-new',
        userId: 'user-1',
        role: UserRole.OWNER,
        isDefault: true,
      },
      'wu-1',
    );
    if (owner.isLeft()) throw owner.value;

    await repository.createWithOwnerAndAccount(
      workspace.value,
      owner.value,
      [],
    );

    expect(order.slice(0, 4)).toEqual([
      'execute',
      'execute',
      'select:update',
      'update:clear-default',
    ]);
  });
});
