import { UserRole } from '@constants/enums';
import { Workspace } from '@modules/workspace/entities/Workspace';
import { TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';
import { right } from '@shared/core/errors/Either';
import { ListWorkspacesController } from './list-workspaces.controller';
import { ListWorkspacesService } from './list-workspaces.service';

describe('ListWorkspacesController', () => {
  it('exposes members on each workspace item', async () => {
    const workspace = Workspace.create({ name: 'Casa' }, 'ws-1')
      .value as Workspace;
    const members = [
      {
        id: 'user-1',
        name: 'Maria',
        avatarUrl: 'https://cdn.example.com/maria.png',
        role: UserRole.OWNER,
      },
      {
        id: 'user-2',
        name: 'João',
        avatarUrl: null,
        role: UserRole.USER,
      },
    ];
    const service = {
      execute: jest.fn().mockResolvedValue(
        right({
          workspaces: [
            { workspace, role: UserRole.OWNER, isDefault: true, members },
          ],
          total: 1,
        }),
      ),
    } as unknown as jest.Mocked<ListWorkspacesService>;

    const controller = new ListWorkspacesController(service);
    const response = await controller.handle(
      { sub: 'user-1' } as TokenPayloadSchema,
      { page: 1, pageSize: 20 },
    );

    expect(response).toEqual({
      data: {
        workspaces: [
          expect.objectContaining({
            id: 'ws-1',
            name: 'Casa',
            role: UserRole.OWNER,
            isDefault: true,
            members,
          }),
        ],
        total: 1,
      },
    });
  });
});
