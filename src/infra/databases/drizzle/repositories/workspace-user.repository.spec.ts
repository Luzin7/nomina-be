import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { WorkspaceUserRepositoryImplementation } from './workspace-user.repository';

describe('WorkspaceUserRepositoryImplementation.setDefaultWorkspace', () => {
  it('sets timeouts, locks the user row FOR UPDATE, then toggles isDefault atomically', async () => {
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
        set: jest.fn((values: { isDefault: boolean }) => ({
          where: jest.fn(async () => {
            order.push(`update:${values.isDefault}`);
          }),
        })),
      })),
    };
    const db = {
      transaction: jest.fn(async (cb: (client: unknown) => Promise<void>) =>
        cb(tx),
      ),
    };
    const repository = new WorkspaceUserRepositoryImplementation({
      db,
    } as unknown as DrizzleService);

    await repository.setDefaultWorkspace('user-1', 'ws-2');

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(order).toEqual([
      'execute',
      'execute',
      'select:update',
      'update:false',
      'update:true',
    ]);
  });
});
