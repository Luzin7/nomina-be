import { AccountType, UserRole } from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { Category } from '@modules/category/entities/Category';
import { Workspace } from '@modules/workspace/entities/Workspace';
import { WorkspaceUser } from '@modules/workspace/entities/WorkspaceUser';
import {
  WorkspaceMemberSummary,
  WorkspaceRepository,
} from '@modules/workspace/repositories/contracts/WorkspaceRepository';
import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { CategoryMapper } from '../mappers/category.mapper';
import { WorkspaceMapper } from '../mappers/workspace.mapper';
import * as schema from '../schema';
import { insertEmergencyGoal } from './emergency-goal';
import { insertOpeningMovement } from './opening-movement';

@Injectable()
export class WorkspaceRepositoryImplementation implements WorkspaceRepository {
  constructor(private readonly drizzle: DrizzleService) {}

  async create(workspace: Workspace): Promise<Workspace> {
    const [createdWorkspace] = await this.drizzle.db
      .insert(schema.workspaces)
      .values({
        id: workspace.id,
        name: workspace.name,
        currency: workspace.currency,
        timezone: workspace.timezone,
        cycle: workspace.cycle,
      })
      .returning();

    return WorkspaceMapper.toDomain(createdWorkspace);
  }

  async createWithOwnerAndAccount(
    workspace: Workspace,
    owner: WorkspaceUser,
    categories: Category[],
  ): Promise<void> {
    await this.drizzle.db.transaction(async (tx) => {
      if (owner.isDefault) {
        await tx.execute(sql`set local lock_timeout = '3s'`);
        await tx.execute(sql`set local statement_timeout = '15s'`);
        await tx
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.id, owner.userId))
          .for('update');
        await tx
          .update(schema.workspaceUsers)
          .set({ isDefault: false })
          .where(
            and(
              eq(schema.workspaceUsers.userId, owner.userId),
              eq(schema.workspaceUsers.isDefault, true),
            ),
          );
      }

      await tx.insert(schema.workspaces).values({
        id: workspace.id,
        name: workspace.name,
        currency: workspace.currency,
        timezone: workspace.timezone,
        cycle: workspace.cycle,
      });

      await tx.insert(schema.workspaceUsers).values({
        id: owner.id,
        userId: owner.userId,
        workspaceId: workspace.id,
        role: owner.role,
        isDefault: owner.isDefault,
        joinedAt: owner.joinedAt,
      });

      const accountId = crypto.randomUUID();
      await tx.insert(schema.accounts).values({
        id: accountId,
        workspaceId: workspace.id,
        name: 'Carteira',
        type: AccountType.CASH,
        balance: 0,
        timezone: workspace.timezone,
      });
      await insertOpeningMovement(tx, {
        workspaceId: workspace.id,
        accountId,
        balance: 0,
        actorId: owner.userId,
      });

      await tx
        .insert(schema.categories)
        .values(
          categories.map((category) => CategoryMapper.toDatabase(category)),
        );

      await insertEmergencyGoal(tx, workspace.id);
    });
  }

  async update(workspace: Workspace): Promise<Workspace> {
    const [updatedWorkspace] = await this.drizzle.db
      .update(schema.workspaces)
      .set({
        name: workspace.name,
        currency: workspace.currency,
        timezone: workspace.timezone,
        cycle: workspace.cycle,
      })
      .where(eq(schema.workspaces.id, workspace.id))
      .returning();

    return WorkspaceMapper.toDomain(updatedWorkspace);
  }

  async delete(id: string): Promise<void> {
    await this.drizzle.db
      .delete(schema.workspaces)
      .where(eq(schema.workspaces.id, id));
  }

  async findById(id: string): Promise<Workspace | null> {
    const [workspace] = await this.drizzle.db
      .select()
      .from(schema.workspaces)
      .where(eq(schema.workspaces.id, id))
      .limit(1);

    return workspace ? WorkspaceMapper.toDomain(workspace) : null;
  }

  async findTimezoneById(id: string): Promise<string | null> {
    return this.drizzle.withStatementTimeout(async (tx) => {
      const [workspace] = await tx
        .select({ timezone: schema.workspaces.timezone })
        .from(schema.workspaces)
        .where(eq(schema.workspaces.id, id))
        .limit(1);

      return workspace?.timezone ?? null;
    });
  }

  async findByMemberUserId(
    userId: string,
    page: number,
    limit: number,
  ): Promise<{
    workspaces: Array<{
      workspace: Workspace;
      role: UserRole;
      isDefault: boolean;
      members: WorkspaceMemberSummary[];
    }>;
    total: number;
  }> {
    const skip = (page - 1) * limit;
    const isMember = eq(schema.workspaceUsers.userId, userId);

    const [rows, [{ totalCount }]] = await Promise.all([
      this.drizzle.db
        .select({
          workspaceUser: schema.workspaceUsers,
          workspace: schema.workspaces,
        })
        .from(schema.workspaceUsers)
        .innerJoin(
          schema.workspaces,
          eq(schema.workspaceUsers.workspaceId, schema.workspaces.id),
        )
        .where(isMember)
        .orderBy(
          desc(schema.workspaceUsers.isDefault),
          asc(schema.workspaceUsers.joinedAt),
          asc(schema.workspaceUsers.id),
        )
        .limit(limit)
        .offset(skip),

      this.drizzle.db
        .select({ totalCount: count() })
        .from(schema.workspaceUsers)
        .where(isMember),
    ]);

    const workspaceIds = rows.map((row) => row.workspace.id);
    const membersByWorkspace =
      await this.findMembersByWorkspaceIds(workspaceIds);

    return {
      workspaces: rows.map((row) => ({
        workspace: WorkspaceMapper.toDomain(row.workspace),
        role: row.workspaceUser.role as UserRole,
        isDefault: row.workspaceUser.isDefault,
        members: membersByWorkspace.get(row.workspace.id) ?? [],
      })),
      total: totalCount,
    };
  }

  private async findMembersByWorkspaceIds(
    workspaceIds: string[],
  ): Promise<Map<string, WorkspaceMemberSummary[]>> {
    const membersByWorkspace = new Map<string, WorkspaceMemberSummary[]>();
    if (workspaceIds.length === 0) return membersByWorkspace;

    const memberRows = await this.drizzle.db
      .select({
        workspaceId: schema.workspaceUsers.workspaceId,
        id: schema.users.id,
        name: schema.users.name,
        avatarUrl: schema.users.avatarUrl,
        role: schema.workspaceUsers.role,
      })
      .from(schema.workspaceUsers)
      .innerJoin(
        schema.users,
        eq(schema.workspaceUsers.userId, schema.users.id),
      )
      .where(inArray(schema.workspaceUsers.workspaceId, workspaceIds))
      .orderBy(
        asc(schema.workspaceUsers.joinedAt),
        asc(schema.workspaceUsers.id),
      );

    for (const row of memberRows) {
      const list = membersByWorkspace.get(row.workspaceId) ?? [];
      list.push({
        id: row.id,
        name: row.name,
        avatarUrl: row.avatarUrl,
        role: row.role as UserRole,
      });
      membersByWorkspace.set(row.workspaceId, list);
    }

    return membersByWorkspace;
  }

  async countOwnedByUserId(userId: string): Promise<number> {
    const [{ totalCount }] = await this.drizzle.db
      .select({ totalCount: count() })
      .from(schema.workspaceUsers)
      .where(
        and(
          eq(schema.workspaceUsers.userId, userId),
          eq(schema.workspaceUsers.role, UserRole.OWNER),
        ),
      );

    return totalCount;
  }
}
