import { UserRole } from '@constants/enums';
import { Workspace } from '@modules/workspace/entities/Workspace';
import { WorkspaceRepository } from '@modules/workspace/repositories/contracts/WorkspaceRepository';
import { ListWorkspacesService } from './list-workspaces.service';

type ServiceRequest = Parameters<
  typeof ListWorkspacesService.prototype.execute
>[0];

function makeRequest(
  overrides: Partial<Record<string, unknown>> = {},
): ServiceRequest {
  return {
    sub: 'user-1',
    page: 1,
    pageSize: 20,
    ...overrides,
  } as ServiceRequest;
}

describe('ListWorkspacesService', () => {
  let service: ListWorkspacesService;
  let workspaceRepository: jest.Mocked<WorkspaceRepository>;

  beforeEach(() => {
    workspaceRepository = {
      create: jest.fn(),
      createWithOwnerAndAccount: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findById: jest.fn(),
      findTimezoneById: jest.fn(),
      findByMemberUserId: jest.fn(),
      countOwnedByUserId: jest.fn(),
    } as jest.Mocked<WorkspaceRepository>;

    service = new ListWorkspacesService(workspaceRepository);
  });

  afterEach(() => jest.clearAllMocks());

  it('should return workspaces and total from repository', async () => {
    workspaceRepository.findByMemberUserId.mockResolvedValue({
      workspaces: [],
      total: 0,
    });

    const result = await service.execute(makeRequest());

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.workspaces).toEqual([]);
      expect(result.value.total).toBe(0);
    }
    expect(workspaceRepository.findByMemberUserId).toHaveBeenCalledWith(
      'user-1',
      1,
      20,
    );
  });

  it('should pass pagination params to repository', async () => {
    workspaceRepository.findByMemberUserId.mockResolvedValue({
      workspaces: [],
      total: 5,
    });

    await service.execute(makeRequest({ page: 2, pageSize: 10 }));

    expect(workspaceRepository.findByMemberUserId).toHaveBeenCalledWith(
      'user-1',
      2,
      10,
    );
  });

  it('should forward workspace members from repository', async () => {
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
    workspaceRepository.findByMemberUserId.mockResolvedValue({
      workspaces: [
        { workspace, role: UserRole.OWNER, isDefault: true, members },
      ],
      total: 1,
    });

    const result = await service.execute(makeRequest());

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.workspaces[0].members).toEqual(members);
    }
  });
});
