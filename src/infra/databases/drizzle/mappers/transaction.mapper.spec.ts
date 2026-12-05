import { TransactionStatus, TransactionType } from '@constants/enums';
import * as schema from '@infra/databases/drizzle/schema';
import { TransactionMapper } from './transaction.mapper';

type TransactionRow = typeof schema.transactions.$inferSelect;

function makeTransactionRow(
  overrides: Partial<TransactionRow> = {},
): TransactionRow {
  return {
    id: 'tx-1',
    workspaceId: 'ws-1',
    accountId: 'acc-1',
    categoryId: 'cat-1',
    destinationAccountId: null,
    title: 'Supermercado',
    merchantKey: null,
    description: null,
    amount: 5000,
    date: new Date('2026-11-10T12:00:00.000Z'),
    type: TransactionType.EXPENSE,
    status: TransactionStatus.COMPLETED,
    installmentGroupId: null,
    installmentNumber: null,
    installmentCount: null,
    recurringId: null,
    recurringDetachedAt: null,
    invoicePeriodMonth: null,
    invoicePeriodYear: null,
    createdBy: null,
    createdAt: new Date('2026-11-10T12:00:00.000Z'),
    updatedAt: null,
    ...overrides,
  };
}

describe('TransactionMapper', () => {
  it('normalises the merchant key for new transactions', () => {
    const entity = TransactionMapper.toDomain(makeTransactionRow());

    expect(TransactionMapper.toNewDatabase(entity).merchantKey).toBe(
      'SUPERMERCADO',
    );
    expect(TransactionMapper.toDatabase(entity).merchantKey).toBeUndefined();
  });

  it('maps createdBy and createdByName to domain and preserves createdBy to database', () => {
    const entity = TransactionMapper.toDomain({
      ...makeTransactionRow({ createdBy: 'user-1' }),
      createdByName: 'Maria Silva',
    });

    expect(entity.createdBy).toBe('user-1');
    expect(entity.createdByName).toBe('Maria Silva');
    expect(TransactionMapper.toDatabase(entity).createdBy).toBe('user-1');
  });

  it('defaults createdBy and createdByName to null when absent', () => {
    const entity = TransactionMapper.toDomain(makeTransactionRow());

    expect(entity.createdBy).toBeNull();
    expect(entity.createdByName).toBeNull();
    expect(TransactionMapper.toDatabase(entity).createdBy).toBeNull();
  });
});
