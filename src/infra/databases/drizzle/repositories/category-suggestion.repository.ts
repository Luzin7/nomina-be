import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { CategorySuggestionRepository } from '@modules/transaction/services/contracts/CategorySuggestionRepository';
import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';

@Injectable()
export class CategorySuggestionRepositoryImplementation implements CategorySuggestionRepository {
  constructor(private readonly drizzle: DrizzleService) {}

  async findCandidates(workspaceId: string) {
    const [categories, history] = await Promise.all([
      this.drizzle.db
        .select({
          id: schema.categories.id,
          name: schema.categories.name,
          type: schema.categories.type,
        })
        .from(schema.categories)
        .where(
          and(
            eq(schema.categories.workspaceId, workspaceId),
            eq(schema.categories.isHidden, false),
          ),
        )
        .orderBy(schema.categories.id),
      this.drizzle.db
        .select({
          title: schema.transactions.title,
          categoryId: schema.transactions.categoryId,
          type: schema.transactions.type,
        })
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.workspaceId, workspaceId),
            eq(schema.transactions.status, 'COMPLETED'),
          ),
        )
        .orderBy(
          desc(schema.transactions.date),
          desc(schema.transactions.createdAt),
          desc(schema.transactions.id),
        )
        .limit(500),
    ]);
    return { categories, history };
  }
}
