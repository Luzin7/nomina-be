import { AccountType, TransactionType } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { ErrorPresenter } from '@infra/presenters/ErrorPresenter';
import { CheckingAccount } from '@modules/account/entities/CheckingAccount';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { makeCreditCard } from '@modules/account/test-helpers/mock-factories';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { Category } from '@modules/category/entities/Category';
import { CategoryNotFoundError } from '@modules/category/errors';
import { CategoryRepository } from '@modules/category/repositories/contracts/CategoryRepository';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { CreditCardTransferNotAllowedError } from '@modules/transaction/errors';
import { TransactionCreationAlreadyProcessedError } from '@modules/transaction/errors/TransactionCreationAlreadyProcessedError';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { UnprocessableEntityException } from '@nestjs/common';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { createHash, randomUUID } from 'crypto';
import { RecurringSuggestionDetectionDispatcher } from '../recurring-suggestions/recurring-suggestion-detection.dispatcher';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { CreateTransactionService } from './create-transaction.service';

function makeRequest(
  overrides: Partial<
    Parameters<typeof CreateTransactionService.prototype.execute>[0]
  > = {},
) {
  return {
    sub: 'user-1',
    workspaceId: 'ws-1',
    accountId: 'acc-1',
    title: 'Grocery',
    amount: 5000n,
    date: '2024-01-15',
    type: TransactionType.EXPENSE,
    categoryId: randomUUID(),
    ...overrides,
  };
}

function makeAccount(workspaceId = 'ws-1', id = 'acc-1') {
  const result = CheckingAccount.create(
    {
      workspaceId,
      name: 'Account',
      type: AccountType.CHECKING,
      timezone: 'America/Sao_Paulo',
      balance: 10000n,
    },
    id,
  );
  if (result.isLeft()) throw result.value;
  return result.value;
}

describe('CreateTransactionService', () => {
  let service: CreateTransactionService;
  let accountRepository: jest.Mocked<AccountRepository>;
  let categoryRepository: jest.Mocked<CategoryRepository>;
  let transactionRepository: jest.Mocked<TransactionRepository>;
  let dateProvider: jest.Mocked<DateProvider>;
  let workspaceTimezone: jest.Mocked<GetWorkspaceTimezoneService>;
  let cacheProvider: jest.Mocked<CacheProvider>;
  let detectionDispatcher: jest.Mocked<RecurringSuggestionDetectionDispatcher>;

  beforeEach(() => {
    accountRepository = {
      findById: jest.fn(),
      create: jest.fn(),
      createWithOpeningMovement: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findByNameAndWorkspaceId: jest.fn(),
      findManyByWorkspaceId: jest.fn(),
      findAllByWorkspaceId: jest.fn(),
      findLastMovementsByWorkspaceId: jest.fn(),
      countByWorkspaceId: jest.fn(),
      updateAutoPay: jest.fn(),
      adjustBalance: jest.fn(),
      listBalanceAdjustments: jest.fn(),
    } as jest.Mocked<AccountRepository>;

    categoryRepository = {
      findById: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      countByWorkspaceId: jest.fn(),
      updateAutoPay: jest.fn(),
      adjustBalance: jest.fn(),
      listBalanceAdjustments: jest.fn(),
      findUniqueByAttributes: jest.fn(),
      findManyByWorkspaceId: jest.fn(),
      countChildren: jest.fn(),
      countTransactions: jest.fn(),
      reassignChildren: jest.fn(),
      findManyByIds: jest.fn(),
      countBudgetAllocations: jest.fn(),
      countRecurringTransactions: jest.fn(),
      findVisibleById: jest.fn(),
      deleteIfUnreferenced: jest.fn(),
    } as jest.Mocked<CategoryRepository>;

    transactionRepository = {
      createWithBalanceUpdate: jest.fn(),
      createBatchWithBalanceUpdate: jest.fn(),
      createInstallmentPlan: jest.fn(),
      create: jest.fn(),
      findUniqueById: jest.fn(),
      listTransactionsByWorkspaceId: jest.fn(),
      sumTransactionsByWorkspaceId: jest.fn(),
      getTopExpensesByCategory: jest.fn(),
      updateWithBalanceEffect: jest.fn(),
      deleteWithBalanceEffect: jest.fn(),
      updateStatusWithBalanceEffect: jest.fn(),
      findDueCardTransactions: jest.fn(),
    } as jest.Mocked<TransactionRepository>;

    dateProvider = {
      startOfDay: jest.fn().mockImplementation((date) => new Date(date)),
      now: jest.fn().mockReturnValue(new Date('2024-01-01')),
      add: jest.fn(),
      format: jest.fn().mockReturnValue('2024-01'),
      toTimezone: jest.fn(),
      addDaysInCurrentDate: jest.fn(),
      parse: jest.fn(),
      endOfDay: jest.fn(),
      startOfMonth: jest.fn(),
      endOfMonth: jest.fn(),
    } as jest.Mocked<DateProvider>;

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
    workspaceTimezone = {
      execute: jest.fn().mockResolvedValue('America/Sao_Paulo'),
    } as unknown as jest.Mocked<GetWorkspaceTimezoneService>;
    detectionDispatcher = {
      notify: jest.fn(),
    } as unknown as jest.Mocked<RecurringSuggestionDetectionDispatcher>;

    service = new CreateTransactionService(
      accountRepository,
      categoryRepository,
      transactionRepository,
      dateProvider,
      workspaceTimezone,
      cacheProvider,
      detectionDispatcher,
    );
  });

  afterEach(() => jest.clearAllMocks());

  function arrangeSuccessMocks() {
    accountRepository.findById.mockResolvedValue(makeAccount());
    categoryRepository.findById.mockResolvedValue({
      id: randomUUID(),
      workspaceId: 'ws-1',
      name: 'Food',
      type: TransactionType.EXPENSE,
      parentId: null,
    } as jest.Mocked<Category>);
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      right(undefined),
    );
  }

  it('should return left(UnauthorizedError) when account is not found', async () => {
    accountRepository.findById.mockResolvedValue(null);

    const result = await service.execute(makeRequest());
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(UnauthorizedError);
  });

  it('should return a 422 domain error when the category is not found', async () => {
    accountRepository.findById.mockResolvedValue(makeAccount());
    categoryRepository.findById.mockResolvedValue(null);

    const result = await service.execute(makeRequest());

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(CategoryNotFoundError);
    expect(() => ErrorPresenter.toHTTP(result.value as Error)).toThrow(
      UnprocessableEntityException,
    );
  });

  it('should return left(UnauthorizedError) when account belongs to different workspace', async () => {
    accountRepository.findById.mockResolvedValue(makeAccount('other-ws'));

    const result = await service.execute(makeRequest());
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(UnauthorizedError);
  });

  it('should return left when TRANSFER has no destinationAccountId', async () => {
    accountRepository.findById.mockResolvedValue(makeAccount());

    const result = await service.execute(
      makeRequest({
        type: TransactionType.TRANSFER,
        destinationAccountId: null,
      }),
    );
    expect(result.isLeft()).toBe(true);
  });

  it('bumps the month of the transaction in the workspace timezone', async () => {
    arrangeSuccessMocks();
    dateProvider.format.mockReturnValue('2023-12');

    await service.execute(makeRequest({ date: '2023-12-15' }));

    expect(workspaceTimezone.execute).toHaveBeenCalledWith('ws-1');
    expect(dateProvider.format).toHaveBeenCalledWith(
      expect.any(Date),
      'YYYY-MM',
      'America/Sao_Paulo',
    );
    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:month:ws-1:2023-12',
      expect.any(Number),
    );
  });

  it('interprets the transaction day in the workspace timezone', async () => {
    arrangeSuccessMocks();
    workspaceTimezone.execute.mockResolvedValue('UTC');
    await service.execute(makeRequest({ date: '2023-12-15' }));
    expect(dateProvider.startOfDay).toHaveBeenCalledWith('2023-12-15', 'UTC');
  });

  it('should create a transaction and return right on success', async () => {
    arrangeSuccessMocks();
    const lockedAccount = makeAccount();
    let deltas: Map<string, bigint> | undefined;
    transactionRepository.createWithBalanceUpdate.mockImplementation(
      (_transaction, applyEffects) => {
        const applied = applyEffects(
          new Map([[lockedAccount.id, lockedAccount]]),
        );
        if (applied.isLeft()) throw applied.value;
        deltas = applied.value;
        return Promise.resolve(right(undefined));
      },
    );

    const result = await service.execute(makeRequest({ date: '2023-12-15' }));
    expect(result.isRight()).toBe(true);
    expect(deltas?.get(lockedAccount.id)).toBe(-5000n);
    expect(transactionRepository.createWithBalanceUpdate).toHaveBeenCalledWith(
      expect.any(Transaction),
      expect.any(Function),
      { actorId: 'user-1' },
    );
  });

  it('notifies detection once after the ledger bump without awaiting it', async () => {
    arrangeSuccessMocks();
    const pendingDetection = new Promise<void>(() => undefined);
    (detectionDispatcher.notify as jest.Mock).mockReturnValue(pendingDetection);

    const result = await service.execute(makeRequest({ date: '2023-12-15' }));

    expect(result.isRight()).toBe(true);
    expect(detectionDispatcher.notify).toHaveBeenCalledTimes(1);
    expect(detectionDispatcher.notify).toHaveBeenCalledWith('ws-1');
    expect(
      cacheProvider.incrementCounter.mock.invocationCallOrder[0],
    ).toBeLessThan(detectionDispatcher.notify.mock.invocationCallOrder[0]);
  });

  it('does not reach detection from inside the repository transaction', async () => {
    arrangeSuccessMocks();
    let notifyCallsInsideTransaction = -1;
    transactionRepository.createWithBalanceUpdate.mockImplementation(() => {
      notifyCallsInsideTransaction =
        detectionDispatcher.notify.mock.calls.length;
      return Promise.resolve(right(undefined));
    });

    await service.execute(makeRequest({ date: '2023-12-15' }));

    expect(notifyCallsInsideTransaction).toBe(0);
    expect(
      transactionRepository.createWithBalanceUpdate.mock.invocationCallOrder[0],
    ).toBeLessThan(detectionDispatcher.notify.mock.invocationCallOrder[0]);
  });

  it('should return left(AccountNotFoundError) when TRANSFER destination is not found', async () => {
    accountRepository.findById
      .mockResolvedValueOnce(makeAccount())
      .mockResolvedValueOnce(null);

    const result = await service.execute(
      makeRequest({
        type: TransactionType.TRANSFER,
        destinationAccountId: 'acc-nonexistent',
      }),
    );
    expect(result.isLeft()).toBe(true);
  });

  describe('TRANSFER', () => {
    function arrangeTransferMocks() {
      accountRepository.findById
        .mockResolvedValueOnce(makeAccount())
        .mockResolvedValueOnce(makeAccount('ws-1', 'acc-2'));
      transactionRepository.createWithBalanceUpdate.mockResolvedValue(
        right(undefined),
      );
    }

    function makeTransferRequest(overrides: { date?: string } = {}) {
      return makeRequest({
        type: TransactionType.TRANSFER,
        destinationAccountId: 'acc-2',
        categoryId: undefined,
        ...overrides,
      });
    }

    it('should create a TRANSFER when the destination account is valid', async () => {
      arrangeTransferMocks();
      const source = makeAccount();
      const destination = makeAccount('ws-1', 'acc-2');
      let deltas: Map<string, bigint> | undefined;
      transactionRepository.createWithBalanceUpdate.mockImplementation(
        (_transaction, applyEffects) => {
          const applied = applyEffects(
            new Map([
              [source.id, source],
              [destination.id, destination],
            ]),
          );
          if (applied.isLeft()) throw applied.value;
          deltas = applied.value;
          return Promise.resolve(right(undefined));
        },
      );

      const result = await service.execute(
        makeTransferRequest({ date: '2023-12-15' }),
      );

      expect(result.isRight()).toBe(true);
      expect(deltas?.get('acc-1')).toBe(-5000n);
      expect(deltas?.get('acc-2')).toBe(5000n);
      expect(
        transactionRepository.createWithBalanceUpdate,
      ).toHaveBeenCalledTimes(1);
    });

    // Transferência não é gasto nem receita: o usuário não escolhe categoria e
    // o backend usa a de sistema, cujo ID é fixo. Sem isso, toda transferência
    // batia na regra de categoria obrigatória e falhava.
    it('should use the system transfer category when none is provided', async () => {
      arrangeTransferMocks();

      const result = await service.execute(makeTransferRequest());

      expect(result.isRight()).toBe(true);
      if (result.isRight()) {
        expect(result.value.categoryId).toBe(SYSTEM_CATEGORY.TRANSFER.id);
      }
      // O ID é constante, então nem chega a consultar o repositório.
      expect(categoryRepository.findById).not.toHaveBeenCalled();
    });

    it('should reject a TRANSFER whose destination is a credit card', async () => {
      accountRepository.findById
        .mockResolvedValueOnce(makeAccount())
        .mockResolvedValueOnce(makeCreditCard({ id: 'acc-cc' }));

      const result = await service.execute(
        makeRequest({
          type: TransactionType.TRANSFER,
          destinationAccountId: 'acc-cc',
          categoryId: undefined,
        }),
      );

      expect(result.isLeft()).toBe(true);
      expect(result.value).toBeInstanceOf(CreditCardTransferNotAllowedError);
    });
  });

  it('sets createdBy from the authenticated user sub', async () => {
    arrangeSuccessMocks();

    const result = await service.execute(makeRequest({ sub: 'author-42' }));

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.createdBy).toBe('author-42');
    }
  });

  it('passes scoped transactionCreationKeyHash when idempotencyKey is provided', async () => {
    arrangeSuccessMocks();

    const result = await service.execute(
      makeRequest({ idempotencyKey: 'idem-tx-1' } as Record<string, unknown>),
    );

    const expectedHash = createHash('sha256')
      .update(
        JSON.stringify(['transaction-create', 'ws-1', 'user-1', 'idem-tx-1']),
      )
      .digest('hex');

    expect(result.isRight()).toBe(true);
    expect(transactionRepository.createWithBalanceUpdate).toHaveBeenCalledWith(
      expect.any(Transaction),
      expect.any(Function),
      { actorId: 'user-1', transactionCreationKeyHash: expectedHash },
    );
  });

  it('propagates TransactionCreationAlreadyProcessedError on duplicate idempotencyKey', async () => {
    arrangeSuccessMocks();
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      left(new TransactionCreationAlreadyProcessedError()),
    );

    const result = await service.execute(
      makeRequest({ idempotencyKey: 'idem-tx-dup' } as Record<string, unknown>),
    );

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(
      TransactionCreationAlreadyProcessedError,
    );
  });
});
