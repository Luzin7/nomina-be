import { BatchCategoryTypeMismatchError } from '@modules/transaction/errors/BatchCategoryTypeMismatchError';
import * as cacheModule from '@shared/cache/report-cache';
import { DayJsDateProvider } from '@providers/date/implementations/Dayjs';
import { TransactionStatus, TransactionType } from '@constants/enums';
import { CreateTransactionsBatchService } from './create-transactions-batch.service';
import { right, left } from '@shared/core/errors/Either';
import { NoFallbackCategoryError } from '@modules/transaction/errors/NoFallbackCategoryError';

describe('CreateTransactionsBatchService', () => {
  it('fails without a category before writing', async () => {
    const accounts = {
      findAllByWorkspaceId: jest
        .fn()
        .mockResolvedValue([{ id: 'acc', workspaceId: 'ws' }]),
    };
    const categories = { findManyByIds: jest.fn() };
    const transactions = { createBatchWithBalanceUpdate: jest.fn() };
    const suggestions = {
      execute: jest.fn().mockResolvedValue(left(new NoFallbackCategoryError())),
    };
    const service = new CreateTransactionsBatchService(
      accounts as never,
      categories as never,
      transactions as never,
      suggestions as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await service.execute({
      items: [
        {
          accountId: 'acc',
          title: 'x',
          amount: 100n,
          date: '2026-12-15',
          type: TransactionType.EXPENSE,
        },
      ],
      workspaceId: 'ws',
      sub: 'user',
      idempotencyKey: 'key',
    });
    expect(result.value).toBeInstanceOf(NoFallbackCategoryError);
    expect(transactions.createBatchWithBalanceUpdate).not.toHaveBeenCalled();
  });
  it('propagates persistence conflicts', async () => {
    const accounts = {
      findAllByWorkspaceId: jest
        .fn()
        .mockResolvedValue([{ id: 'acc', workspaceId: 'ws' }]),
    };
    const categories = { findManyByIds: jest.fn().mockResolvedValue([]) };
    const conflict = new NoFallbackCategoryError();
    const transactions = {
      createBatchWithBalanceUpdate: jest.fn().mockResolvedValue(left(conflict)),
    };
    const suggestions = {
      execute: jest
        .fn()
        .mockResolvedValue(
          right([
            { categoryId: 'cat', confidence: 'fallback', source: 'fallback' },
          ]),
        ),
    };
    const dates = {
      startOfDay: jest.fn().mockReturnValue(new Date('2026-12-15T00:00:00Z')),
      now: jest.fn().mockReturnValue(new Date('2026-12-16T00:00:00Z')),
    };
    const timezone = { execute: jest.fn().mockResolvedValue('UTC') };
    const service = new CreateTransactionsBatchService(
      accounts as never,
      categories as never,
      transactions as never,
      suggestions as never,
      dates as never,
      timezone as never,
      {} as never,
      {} as never,
    );
    const result = await service.execute({
      items: [
        {
          accountId: 'acc',
          title: 'x',
          amount: 100n,
          date: '2026-12-15',
          type: TransactionType.EXPENSE,
        },
      ],
      workspaceId: 'ws',
      sub: 'user',
      idempotencyKey: 'key',
    });
    expect(result.value).toBe(conflict);
  });
  it('uses workspace local dates and invalidates unique months once', async () => {
    const accounts = {
      findAllByWorkspaceId: jest
        .fn()
        .mockResolvedValue([{ id: 'acc', workspaceId: 'ws' }]),
    };
    const categories = { findManyByIds: jest.fn() };
    const transactions = {
      createBatchWithBalanceUpdate: jest
        .fn()
        .mockImplementation(async ({ transactions: items }) =>
          right(items.map((item: { id: string }) => item.id)),
        ),
    };
    const suggestions = {
      execute: jest.fn().mockResolvedValue(
        right([
          { categoryId: 'cat', confidence: 'fallback', source: 'fallback' },
          { categoryId: 'cat', confidence: 'fallback', source: 'fallback' },
        ]),
      ),
    };
    const dates = new DayJsDateProvider();
    jest.spyOn(dates, 'now').mockReturnValue(new Date('2026-12-16T02:30:00Z'));
    const timezone = {
      execute: jest.fn().mockResolvedValue('America/Sao_Paulo'),
    };
    const detection = { notify: jest.fn() };
    const invalidate = jest
      .spyOn(cacheModule, 'invalidateMonthReads')
      .mockResolvedValue(undefined);
    const service = new CreateTransactionsBatchService(
      accounts as never,
      categories as never,
      transactions as never,
      suggestions as never,
      dates,
      timezone as never,
      {} as never,
      detection as never,
    );
    const base = {
      accountId: 'acc',
      title: 'x',
      amount: 100n,
      type: TransactionType.EXPENSE,
    };
    const result = await service.execute({
      items: [
        { ...base, date: '2026-12-15' },
        { ...base, date: '2026-12-16' },
      ],
      workspaceId: 'ws',
      sub: 'user',
      idempotencyKey: 'key',
    });
    expect(result.isRight()).toBe(true);
    if (result.isLeft()) throw result.value;
    expect(
      result.value.transactions.map((item) => [
        item.date.toISOString(),
        item.status,
      ]),
    ).toEqual([
      ['2026-12-15T03:00:00.000Z', TransactionStatus.COMPLETED],
      ['2026-12-16T03:00:00.000Z', TransactionStatus.PENDING],
    ]);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith(
      expect.anything(),
      'ws',
      ['2026-12'],
      'create-transaction-batch',
    );
    expect(detection.notify).toHaveBeenCalledTimes(1);
    invalidate.mockRestore();
  });
  it('rejects an explicit category of another type before writing', async () => {
    const accounts = {
      findAllByWorkspaceId: jest
        .fn()
        .mockResolvedValue([{ id: 'acc', workspaceId: 'ws' }]),
    };
    const categories = {
      findManyByIds: jest.fn().mockResolvedValue([
        {
          id: 'cat',
          workspaceId: 'ws',
          isHidden: false,
          type: TransactionType.INCOME,
        },
      ]),
    };
    const transactions = { createBatchWithBalanceUpdate: jest.fn() };
    const service = new CreateTransactionsBatchService(
      accounts as never,
      categories as never,
      transactions as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await service.execute({
      items: [
        {
          accountId: 'acc',
          categoryId: 'cat',
          title: 'x',
          amount: 100n,
          date: '2026-12-15',
          type: TransactionType.EXPENSE,
        },
      ],
      workspaceId: 'ws',
      sub: 'user',
      idempotencyKey: 'key',
    });
    expect(result.value).toBeInstanceOf(BatchCategoryTypeMismatchError);
    expect(transactions.createBatchWithBalanceUpdate).not.toHaveBeenCalled();
  });
});
