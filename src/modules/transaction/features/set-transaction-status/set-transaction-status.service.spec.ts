import { TransactionStatus } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { AccountNotFoundError } from '@modules/account/errors';
import {
  TransactionAlreadyCompletedError,
  TransactionNotFoundError,
} from '@modules/transaction/errors';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { makeTransactionWithStatus } from '@modules/transaction/test-helpers/mock-factories';
import { left, right } from '@shared/core/errors/Either';
import { RecurringSuggestionDetectionDispatcher } from '../recurring-suggestions/recurring-suggestion-detection.dispatcher';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { SetTransactionStatusService } from './set-transaction-status.service';

type ServiceRequest = Parameters<
  typeof SetTransactionStatusService.prototype.execute
>[0];

function makeRequest(overrides: Partial<ServiceRequest> = {}): ServiceRequest {
  return {
    transactionId: 'tx-1',
    workspaceId: 'ws-1',
    sub: 'user-1',
    status: TransactionStatus.COMPLETED,
    ...overrides,
  };
}

describe('SetTransactionStatusService', () => {
  let service: SetTransactionStatusService;
  let transactionRepository: jest.Mocked<TransactionRepository>;
  let cacheProvider: jest.Mocked<CacheProvider>;
  let dateProvider: jest.Mocked<DateProvider>;
  let workspaceTimezone: jest.Mocked<GetWorkspaceTimezoneService>;
  let detectionDispatcher: jest.Mocked<RecurringSuggestionDetectionDispatcher>;

  beforeEach(() => {
    transactionRepository = {
      create: jest.fn(),
      findUniqueById: jest.fn(),
      listTransactionsByWorkspaceId: jest.fn(),
      sumTransactionsByWorkspaceId: jest.fn(),
      getTopExpensesByCategory: jest.fn(),
      createWithBalanceUpdate: jest.fn(),
      createBatchWithBalanceUpdate: jest.fn(),
      createInstallmentPlan: jest.fn(),
      updateWithBalanceEffect: jest.fn(),
      deleteWithBalanceEffect: jest.fn(),
      updateStatusWithBalanceEffect: jest.fn(),
      findDueCardTransactions: jest.fn(),
    } as jest.Mocked<TransactionRepository>;

    cacheProvider = {
      onModuleDestroy: jest.fn(),
      ping: jest.fn().mockResolvedValue(false),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(true),
      del: jest.fn().mockResolvedValue(true),
      exists: jest.fn().mockResolvedValue(false),
      acquireLock: jest.fn().mockResolvedValue(true),
      releaseLock: jest.fn().mockResolvedValue(true),
      delByPattern: jest.fn().mockResolvedValue(0),
      incrementCounter: jest.fn().mockResolvedValue(1),
      getClient: jest.fn().mockReturnValue(null),
      isAvailable: jest.fn().mockReturnValue(false),
    } as unknown as jest.Mocked<CacheProvider>;

    dateProvider = {
      format: jest.fn((date: Date) => date.toISOString().slice(0, 7)),
    } as unknown as jest.Mocked<DateProvider>;
    workspaceTimezone = {
      execute: jest.fn().mockResolvedValue('America/Sao_Paulo'),
    } as unknown as jest.Mocked<GetWorkspaceTimezoneService>;
    detectionDispatcher = {
      notify: jest.fn(),
    } as unknown as jest.Mocked<RecurringSuggestionDetectionDispatcher>;

    service = new SetTransactionStatusService(
      transactionRepository,
      dateProvider,
      workspaceTimezone,
      cacheProvider,
      detectionDispatcher,
    );
  });

  afterEach(() => jest.clearAllMocks());

  it('should request the desired status scoped by workspace', async () => {
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      right(makeTransactionWithStatus(TransactionStatus.COMPLETED)),
    );

    await service.execute(
      makeRequest({ status: TransactionStatus.PENDING, workspaceId: 'ws-9' }),
    );

    expect(
      transactionRepository.updateStatusWithBalanceEffect,
    ).toHaveBeenCalledWith(
      {
        transactionId: 'tx-1',
        workspaceId: 'ws-9',
        status: TransactionStatus.PENDING,
      },
      { actorId: 'user-1' },
    );
  });

  it('should return left(TransactionNotFoundError) from the repository', async () => {
    const notFound = new TransactionNotFoundError();
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      left(notFound),
    );

    const result = await service.execute(makeRequest());

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBe(notFound);
  });

  it('should return left(TransactionAlreadyCompletedError) from the repository', async () => {
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      left(new TransactionAlreadyCompletedError()),
    );

    const result = await service.execute(makeRequest());

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(TransactionAlreadyCompletedError);
  });

  it('should propagate left(AccountNotFoundError) from the repository', async () => {
    const accountNotFound = new AccountNotFoundError('Conta não encontrada.');
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      left(accountNotFound),
    );

    const result = await service.execute(makeRequest());

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBe(accountNotFound);
  });

  it('should return the transaction confirmed by the repository', async () => {
    const confirmed = makeTransactionWithStatus(TransactionStatus.PENDING);
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      right(confirmed),
    );

    const result = await service.execute(makeRequest());

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.status).toBe(TransactionStatus.PENDING);
    }
  });

  it('should invalidate workspace reports after a confirmed change', async () => {
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      right(makeTransactionWithStatus(TransactionStatus.COMPLETED)),
    );

    await service.execute(makeRequest());

    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:ws-1',
      expect.any(Number),
    );
    expect(cacheProvider.delByPattern).not.toHaveBeenCalled();
  });

  it('notifies detection once after the ledger bump without awaiting it', async () => {
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      right(makeTransactionWithStatus(TransactionStatus.COMPLETED)),
    );
    const pendingDetection = new Promise<void>(() => undefined);
    (detectionDispatcher.notify as jest.Mock).mockReturnValue(pendingDetection);

    const result = await service.execute(makeRequest());

    expect(result.isRight()).toBe(true);
    expect(detectionDispatcher.notify).toHaveBeenCalledTimes(1);
    expect(detectionDispatcher.notify).toHaveBeenCalledWith('ws-1');
    expect(
      cacheProvider.incrementCounter.mock.invocationCallOrder[0],
    ).toBeLessThan(detectionDispatcher.notify.mock.invocationCallOrder[0]);
  });

  it('does not notify detection when the change is rejected', async () => {
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      left(new TransactionNotFoundError()),
    );

    await service.execute(makeRequest());

    expect(detectionDispatcher.notify).not.toHaveBeenCalled();
  });

  it('should not touch the cache when the change is rejected', async () => {
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      left(new TransactionNotFoundError()),
    );

    await service.execute(makeRequest());

    expect(cacheProvider.delByPattern).not.toHaveBeenCalled();
  });

  it('bumps the month of the updated transaction in the workspace timezone', async () => {
    const transaction = makeTransactionWithStatus(TransactionStatus.COMPLETED);
    transactionRepository.updateStatusWithBalanceEffect.mockResolvedValue(
      right(transaction),
    );

    await service.execute(makeRequest());

    expect(workspaceTimezone.execute).toHaveBeenCalledWith('ws-1');
    expect(dateProvider.format).toHaveBeenCalledWith(
      transaction.date,
      'YYYY-MM',
      'America/Sao_Paulo',
    );
    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:month:ws-1:' +
        transaction.date.toISOString().slice(0, 7),
      expect.any(Number),
    );
  });
});
