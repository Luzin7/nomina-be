import { TransactionStatus, TransactionType } from '@constants/enums';
import * as schema from '@infra/databases/drizzle/schema';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { normaliseMerchant } from '@shared/utils/normalise-merchant';

type TransactionDrizzle = typeof schema.transactions.$inferSelect;
type TransactionDrizzleWithAuthor = TransactionDrizzle & {
  createdByName?: string | null;
};
type TransactionDrizzleInsert = typeof schema.transactions.$inferInsert;

export class TransactionMapper {
  static toNewDatabase(entity: Transaction): TransactionDrizzleInsert {
    return {
      ...TransactionMapper.toDatabase(entity),
      merchantKey: normaliseMerchant(entity.title) || null,
    };
  }

  static toDomain(raw: TransactionDrizzleWithAuthor): Transaction {
    return Transaction.restore(
      {
        workspaceId: raw.workspaceId,
        accountId: raw.accountId,
        categoryId: raw.categoryId,
        destinationAccountId: raw.destinationAccountId ?? null,
        title: raw.title,
        description: raw.description ?? null,
        amount: BigInt(raw.amount),
        date: raw.date,
        type: raw.type as TransactionType,
        status: raw.status as TransactionStatus,
        recurringId: raw.recurringId ?? null,
        installmentGroupId: raw.installmentGroupId ?? null,
        installmentNumber: raw.installmentNumber ?? null,
        installmentCount: raw.installmentCount ?? null,
        invoicePeriodMonth: raw.invoicePeriodMonth ?? null,
        invoicePeriodYear: raw.invoicePeriodYear ?? null,
        createdBy: raw.createdBy ?? null,
        createdByName: raw.createdByName ?? null,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt ?? null,
      },
      raw.id,
    );
  }

  static toDatabase(entity: Transaction): TransactionDrizzleInsert {
    return {
      id: entity.id,
      workspaceId: entity.workspaceId,
      accountId: entity.accountId,
      categoryId: entity.categoryId,
      destinationAccountId: entity.destinationAccountId,
      title: entity.title,
      description: entity.description,
      amount: Number(entity.amount),
      date: entity.date,
      type: entity.type,
      status: entity.status,
      recurringId: entity.recurringId,
      installmentGroupId: entity.installmentGroupId,
      installmentNumber: entity.installmentNumber,
      installmentCount: entity.installmentCount,
      invoicePeriodMonth: entity.invoicePeriodMonth,
      invoicePeriodYear: entity.invoicePeriodYear,
      createdBy: entity.createdBy,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt ?? null,
    };
  }
}
