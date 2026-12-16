import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import {
  accounts,
  categories,
  transactions,
} from '@infra/databases/drizzle/schema';
import { FrequentRepository } from '@modules/transaction/features/list-frequent-transactions/frequent.repository';
import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';

@Injectable()
export class FrequentRepositoryImplementation implements FrequentRepository {
  constructor(private readonly drizzle: DrizzleService) {}
  async findRecent(workspaceId: string) {
    return this.drizzle.db
      .select({
        title: transactions.title,
        accountId: transactions.accountId,
        categoryId: transactions.categoryId,
        amount: transactions.amount,
        date: transactions.date,
      })
      .from(transactions)
      .innerJoin(
        accounts,
        and(
          eq(accounts.id, transactions.accountId),
          eq(accounts.workspaceId, workspaceId),
        ),
      )
      .innerJoin(
        categories,
        and(
          eq(categories.id, transactions.categoryId),
          eq(categories.isHidden, false),
          eq(categories.workspaceId, workspaceId),
          eq(categories.isSystemCategory, false),
        ),
      )
      .where(
        and(
          eq(transactions.workspaceId, workspaceId),
          eq(transactions.status, 'COMPLETED'),
          eq(transactions.type, 'EXPENSE'),
        ),
      )
      .orderBy(
        desc(transactions.date),
        desc(transactions.createdAt),
        desc(transactions.id),
      )
      .limit(300);
  }
}
