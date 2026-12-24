import { randomUUID } from 'node:crypto';
import {
  AccountType,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { CheckingAccount } from '@modules/account/entities/CheckingAccount';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { CategoryNotFoundError } from '@modules/category/errors';
import {
  ShoppingCategoryRequiredError,
  ShoppingCheckoutConflictError,
  ShoppingCheckoutPersistenceError,
  ShoppingExistingTransactionInvalidError,
  ShoppingProductNotFoundError,
  ShoppingPurchasedMonthMismatchError,
} from '@modules/shopping/errors';
import {
  ShoppingCheckoutDetailRecord,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { payloadHash } from '@modules/shopping/shopping';
import { TransactionCreationAlreadyProcessedError } from '@modules/transaction/errors/TransactionCreationAlreadyProcessedError';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Test } from '@nestjs/testing';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { CreateShoppingCheckoutService } from './create-shopping-checkout.service';

const makeAccount = (workspaceId: string, id = randomUUID()) => {
  const result = CheckingAccount.create(
    {
      workspaceId,
      name: 'Conta Corrente',
      type: AccountType.CHECKING,
      balance: 100_000n,
      timezone: 'America/Recife',
    },
    id,
  );
  if (result.isLeft()) throw result.value;
  return result.value;
};

const makeCheckoutRecord = (
  overrides: Partial<ShoppingCheckoutDetailRecord> = {},
): ShoppingCheckoutDetailRecord => ({
  id: randomUUID(),
  workspaceId: randomUUID(),
  tripId: randomUUID(),
  clientCheckoutId: 'chk-1',
  payloadHash: 'hash',
  transactionId: randomUUID(),
  accountId: randomUUID(),
  purchasedAt: new Date('2026-01-15T12:00:00Z'),
  itemsSumCents: 1000,
  totalPaidCents: 1200,
  adjustmentCents: 200,
  createdBy: randomUUID(),
  createdAt: new Date('2026-01-15T12:00:00Z'),
  items: [],
  ...overrides,
});

const buildSut = async () => {
  const shoppingRepo: jest.Mocked<ShoppingRepository> = {
    findTripByMonth: jest.fn(),
    findCheckoutsByTrip: jest.fn(),
    findCheckoutByClientId: jest.fn().mockResolvedValue(null),
    findCheckoutDetailById: jest.fn(),
    findCheckoutByTransactionId: jest.fn(),
    searchProducts: jest.fn(),
    findProductById: jest.fn(),
    findProductsByIds: jest.fn().mockResolvedValue([]),
    findProductHistory: jest.fn(),
    findMissingProducts: jest.fn(),
    dismissMissingProduct: jest.fn(),
    findRootSupermercadoCategory: jest.fn(),
    findCategoriesByIds: jest.fn().mockResolvedValue([]),
    findExistingTransactionForAttach: jest.fn(),
    runCheckoutTransaction: jest.fn(<Result>(work: () => Promise<Result>) =>
      work(),
    ) as jest.Mocked<ShoppingRepository>['runCheckoutTransaction'],
    persistCheckoutRecord: jest.fn(),
  };
  const accountRepo: jest.Mocked<Pick<AccountRepository, 'findById'>> = {
    findById: jest.fn(),
  };
  const transactionRepo: jest.Mocked<
    Pick<TransactionRepository, 'createWithBalanceUpdate'>
  > = {
    createWithBalanceUpdate: jest.fn(),
  };
  const timezone: jest.Mocked<Pick<GetWorkspaceTimezoneService, 'execute'>> = {
    execute: jest.fn().mockResolvedValue('America/Recife'),
  };
  const dateProvider: jest.Mocked<Pick<DateProvider, 'startOfDay' | 'format'>> =
    {
      startOfDay: jest.fn((d: string | Date) => new Date(`${d}T03:00:00.000Z`)),
      format: jest.fn().mockReturnValue('2026-01'),
    };
  const cache: jest.Mocked<CacheProvider> = {
    isEnabled: true,
    incrementCounter: jest.fn().mockResolvedValue(1),
    readCounter: jest.fn().mockResolvedValue(1),
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    exists: jest.fn(),
    acquireLock: jest.fn(),
    releaseLock: jest.fn(),
    delByPattern: jest.fn(),
  };

  const testingModule = await Test.createTestingModule({
    providers: [
      CreateShoppingCheckoutService,
      { provide: ShoppingRepository, useValue: shoppingRepo },
      { provide: AccountRepository, useValue: accountRepo },
      { provide: TransactionRepository, useValue: transactionRepo },
      { provide: GetWorkspaceTimezoneService, useValue: timezone },
      { provide: DateProvider, useValue: dateProvider },
      { provide: CacheProvider, useValue: cache },
    ],
  }).compile();
  const sut = testingModule.get(CreateShoppingCheckoutService);

  return {
    sut,
    shoppingRepo,
    accountRepo,
    transactionRepo,
    dateProvider,
    cache,
  };
};

describe('CreateShoppingCheckoutService', () => {
  const workspaceId = randomUUID();
  const sub = randomUUID();
  const accountId = randomUUID();
  const supermercadoId = randomUUID();
  const baseRequest = {
    workspaceId,
    sub,
    clientCheckoutId: 'chk-1',
    monthKey: '2026-01',
    accountId,
    purchasedAt: '2026-01-15',
    totalPaidCents: 1200,
    items: [
      {
        name: 'Café',
        quantityMilli: 1000,
        unit: 'un' as const,
        unitPriceCents: 1000,
      },
    ],
  };

  it('replays existing checkout when payload hash matches without debit or invalidation', async () => {
    const { sut, shoppingRepo, transactionRepo, cache } = await buildSut();
    const existing = makeCheckoutRecord({
      workspaceId,
      accountId,
      payloadHash: payloadHash(baseRequest),
    });
    shoppingRepo.findCheckoutByClientId.mockResolvedValueOnce(existing);

    const result = await sut.execute(baseRequest);

    expect(result).toEqual(right(existing));
    expect(transactionRepo.createWithBalanceUpdate).not.toHaveBeenCalled();
    expect(cache.incrementCounter).not.toHaveBeenCalled();
  });

  it('returns 409 conflict when clientCheckoutId matches with different payload', async () => {
    const { sut, shoppingRepo } = await buildSut();
    shoppingRepo.findCheckoutByClientId.mockResolvedValueOnce(
      makeCheckoutRecord({ workspaceId, payloadHash: 'different-hash' }),
    );

    const result = await sut.execute(baseRequest);

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(ShoppingCheckoutConflictError);
  });

  it('rejects cross-workspace account, category, or product references', async () => {
    const { sut, accountRepo, shoppingRepo } = await buildSut();
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(randomUUID(), accountId),
    );
    expect((await sut.execute(baseRequest)).value).toBeInstanceOf(
      UnauthorizedError,
    );

    accountRepo.findById.mockResolvedValue(makeAccount(workspaceId, accountId));
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValue({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    shoppingRepo.findCategoriesByIds.mockResolvedValueOnce([]);
    const badCategory = await sut.execute({
      ...baseRequest,
      items: [{ ...baseRequest.items[0], categoryId: randomUUID() }],
    });
    expect(badCategory.value).toBeInstanceOf(CategoryNotFoundError);

    shoppingRepo.findProductsByIds.mockResolvedValueOnce([]);
    const badProduct = await sut.execute({
      ...baseRequest,
      items: [{ ...baseRequest.items[0], productId: randomUUID() }],
    });
    expect(badProduct.value).toBeInstanceOf(ShoppingProductNotFoundError);
  });

  it('rejects purchasedAt whose workspace month differs from monthKey', async () => {
    const { sut, accountRepo, dateProvider } = await buildSut();
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    dateProvider.format.mockReturnValueOnce('2026-02');

    const result = await sut.execute(baseRequest);

    expect(result.value).toBeInstanceOf(ShoppingPurchasedMonthMismatchError);
  });

  it('fails when Supermercado root category does not exist', async () => {
    const { sut, accountRepo, shoppingRepo } = await buildSut();
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce(null);

    const result = await sut.execute(baseRequest);

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(ShoppingCategoryRequiredError);
  });

  it('creates one expense transaction, persists adjustment, and invalidates month reads', async () => {
    const { sut, accountRepo, shoppingRepo, transactionRepo, cache } =
      await buildSut();
    const account = makeAccount(workspaceId, accountId);
    const createdCheckout = makeCheckoutRecord({
      workspaceId,
      accountId,
      itemsSumCents: 1000,
      totalPaidCents: 1200,
      adjustmentCents: 200,
    });
    accountRepo.findById.mockResolvedValueOnce(account);
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    shoppingRepo.persistCheckoutRecord.mockResolvedValueOnce(createdCheckout);
    transactionRepo.createWithBalanceUpdate.mockImplementationOnce(
      async (tx, applyEffects, context) => {
        const locked = new Map([[account.id, account]]);
        const applied = applyEffects(locked);
        expect(applied.isRight()).toBe(true);
        if (context.validate) {
          const valid = await context.validate(locked);
          expect(valid.isRight()).toBe(true);
        }
        await context.afterPersist?.(tx.id ?? randomUUID());
        return right(undefined);
      },
    );

    const result = await sut.execute(baseRequest);

    expect(result).toEqual(right(createdCheckout));
    expect(shoppingRepo.persistCheckoutRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        itemsSumCents: 1000,
        totalPaidCents: 1200,
        adjustmentCents: 200,
      }),
    );
    expect(account.balance).toBe(98_800n);
    expect(cache.incrementCounter).toHaveBeenCalled();
  });

  it('returns persistence error when transaction finishes without creating checkout record', async () => {
    const { sut, accountRepo, shoppingRepo, transactionRepo } =
      await buildSut();
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    transactionRepo.createWithBalanceUpdate.mockResolvedValueOnce(
      right(undefined),
    );

    const result = await sut.execute(baseRequest);

    expect(result.value).toBeInstanceOf(ShoppingCheckoutPersistenceError);
  });

  it('replays winner receipt after concurrent transaction key conflict', async () => {
    const { sut, accountRepo, shoppingRepo, transactionRepo } =
      await buildSut();
    const winner = makeCheckoutRecord({
      workspaceId,
      accountId,
      payloadHash: payloadHash(baseRequest),
    });
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    shoppingRepo.findCheckoutByClientId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winner);
    transactionRepo.createWithBalanceUpdate.mockResolvedValueOnce(
      left(new TransactionCreationAlreadyProcessedError()),
    );

    const result = await sut.execute(baseRequest);

    expect(result).toEqual(right(winner));
  });

  it('rejects an expense from a different local month before persistence', async () => {
    const { sut, accountRepo, shoppingRepo, dateProvider } = await buildSut();
    const date = new Date('2026-01-01T02:59:59Z');
    const existingTransactionId = randomUUID();
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    shoppingRepo.findExistingTransactionForAttach.mockResolvedValueOnce({
      id: existingTransactionId,
      workspaceId,
      accountId,
      date,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.COMPLETED,
      affectsBalance: true,
      amount: 1200n,
    });
    dateProvider.format
      .mockReturnValueOnce('2026-01')
      .mockReturnValueOnce('2025-12');

    const result = await sut.execute({ ...baseRequest, existingTransactionId });

    expect(result.value).toBeInstanceOf(ShoppingPurchasedMonthMismatchError);
    expect(dateProvider.format).toHaveBeenCalledWith(
      date,
      'YYYY-MM',
      'America/Recife',
    );
    expect(shoppingRepo.persistCheckoutRecord).not.toHaveBeenCalled();
  });

  it('attaches to valid existing expense transaction without creating a debit or invalidating cache', async () => {
    const { sut, accountRepo, shoppingRepo, transactionRepo, cache } =
      await buildSut();
    const existingTransactionId = randomUUID();
    const attached = makeCheckoutRecord({
      workspaceId,
      accountId,
      transactionId: existingTransactionId,
    });
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    shoppingRepo.findExistingTransactionForAttach.mockResolvedValueOnce({
      id: existingTransactionId,
      workspaceId,
      accountId,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.COMPLETED,
      affectsBalance: true,
      amount: 1200n,
      date: new Date('2026-01-15T12:00:00Z'),
    });
    shoppingRepo.persistCheckoutRecord.mockResolvedValueOnce(attached);

    const result = await sut.execute({
      ...baseRequest,
      existingTransactionId,
    });

    expect(result).toEqual(right(attached));
    expect(transactionRepo.createWithBalanceUpdate).not.toHaveBeenCalled();
    expect(cache.incrementCounter).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'missing or cross-workspace',
      tx: null,
    },
    {
      label: 'wrong account',
      tx: {
        id: 'tx',
        workspaceId,
        accountId: randomUUID(),
        type: TransactionType.EXPENSE,
        status: TransactionStatus.COMPLETED,
        affectsBalance: true,
        amount: 1200n,
      },
    },
    {
      label: 'non-EXPENSE type',
      tx: {
        id: 'tx',
        workspaceId,
        accountId,
        type: TransactionType.INCOME,
        status: TransactionStatus.COMPLETED,
        affectsBalance: true,
        amount: 1200n,
      },
    },
    {
      label: 'non-COMPLETED status',
      tx: {
        id: 'tx',
        workspaceId,
        accountId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        affectsBalance: true,
        amount: 1200n,
      },
    },
    {
      label: 'CANCELLED status',
      tx: {
        id: 'tx',
        workspaceId,
        accountId,
        type: TransactionType.EXPENSE,
        status: 'CANCELLED',
        affectsBalance: true,
        amount: 1200n,
      },
    },
    {
      label: 'historical transaction with affectsBalance false',
      tx: {
        id: 'tx',
        workspaceId,
        accountId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.COMPLETED,
        affectsBalance: false,
        amount: 1200n,
      },
    },
    {
      label: 'amount mismatch',
      tx: {
        id: 'tx',
        workspaceId,
        accountId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.COMPLETED,
        affectsBalance: true,
        amount: 999n,
      },
    },
  ])('rejects attaching existing transaction: $label', async ({ tx }) => {
    const { sut, accountRepo, shoppingRepo } = await buildSut();
    accountRepo.findById.mockResolvedValueOnce(
      makeAccount(workspaceId, accountId),
    );
    shoppingRepo.findRootSupermercadoCategory.mockResolvedValueOnce({
      id: supermercadoId,
      name: 'Supermercado',
      workspaceId,
      parentId: null,
    });
    shoppingRepo.findExistingTransactionForAttach.mockResolvedValueOnce(
      tx && { ...tx, date: new Date('2026-01-15T12:00:00Z') },
    );

    const result = await sut.execute({
      ...baseRequest,
      existingTransactionId: randomUUID(),
    });

    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(
      ShoppingExistingTransactionInvalidError,
    );
  });
});
