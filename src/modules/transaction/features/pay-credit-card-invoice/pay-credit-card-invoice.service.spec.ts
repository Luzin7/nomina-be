import { BalanceMovementCause, TransactionStatus } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import { AnyAccount } from '@modules/account/entities/types';
import {
  AccountNotFoundError,
  CreditCardCycleNotConfiguredError,
  InvalidAccountError,
} from '@modules/account/errors';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { CardInvoiceRepository } from '@modules/account/repositories/contracts/CardInvoiceRepository';
import {
  makeCheckingAccount,
  makeCreditCard,
} from '@modules/account/test-helpers/mock-factories';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import {
  CannotPayInvoiceWithCreditCardError,
  SourceAndDestinationAccountMustBeDifferentError,
} from '@modules/transaction/errors';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { left, right } from '@shared/core/errors/Either';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { PayCreditCardInvoiceService } from './pay-credit-card-invoice.service';

type ServiceRequest = Parameters<
  typeof PayCreditCardInvoiceService.prototype.execute
>[0];

function makeRequest(
  overrides: Partial<Record<string, unknown>> = {},
): ServiceRequest {
  return {
    creditCardAccountId: 'acc-cc',
    sourceAccountId: 'acc-src',
    amount: 1000,
    workspaceId: 'ws-1',
    sub: 'user-1',
    name: 'User',
    role: 'USER',
    ...overrides,
  } as ServiceRequest;
}

describe('PayCreditCardInvoiceService', () => {
  let service: PayCreditCardInvoiceService;
  let accountRepository: jest.Mocked<AccountRepository>;
  let transactionRepository: jest.Mocked<TransactionRepository>;
  let dateProvider: jest.Mocked<DateProvider>;
  let workspaceTimezone: jest.Mocked<GetWorkspaceTimezoneService>;
  let cacheProvider: jest.Mocked<CacheProvider>;

  beforeEach(() => {
    accountRepository = {
      findByNameAndWorkspaceId: jest.fn(),
      create: jest.fn(),
      createWithOpeningMovement: jest.fn(),
      findById: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findManyByWorkspaceId: jest.fn(),
      findAllByWorkspaceId: jest.fn(),
      findLastMovementsByWorkspaceId: jest.fn(),
      countByWorkspaceId: jest.fn(),
      updateAutoPay: jest.fn(),
      adjustBalance: jest.fn(),
      listBalanceAdjustments: jest.fn(),
    } as jest.Mocked<AccountRepository>;

    transactionRepository = {
      create: jest.fn(),
      findUniqueById: jest.fn(),
      listTransactionsByWorkspaceId: jest.fn(),
      sumTransactionsByWorkspaceId: jest.fn(),
      getTopExpensesByCategory: jest.fn(),
      createWithBalanceUpdate: jest.fn(),
      createInstallmentPlan: jest.fn(),
      updateWithBalanceEffect: jest.fn(),
      deleteWithBalanceEffect: jest.fn(),
      updateStatusWithBalanceEffect: jest.fn(),
      findDueCardTransactions: jest.fn(),
    } as jest.Mocked<TransactionRepository>;

    dateProvider = {
      now: jest.fn().mockReturnValue(new Date()),
      startOfDay: jest.fn().mockReturnValue(new Date()),
      add: jest.fn(),
      format: jest.fn((_date: Date, pattern: string) =>
        pattern === 'YYYY-MM' ? '2024-08' : '2024-08-05',
      ),
      toTimezone: jest.fn(),
      addDaysInCurrentDate: jest.fn(),
      parse: jest.fn(),
      endOfDay: jest.fn(),
      startOfMonth: jest.fn(),
    } as unknown as jest.Mocked<DateProvider>;

    workspaceTimezone = {
      execute: jest.fn().mockResolvedValue('UTC'),
    } as unknown as jest.Mocked<GetWorkspaceTimezoneService>;
    cacheProvider = {
      delByPattern: jest.fn().mockResolvedValue(0),
      incrementCounter: jest.fn().mockResolvedValue(1),
    } as unknown as jest.Mocked<CacheProvider>;

    service = new PayCreditCardInvoiceService(
      accountRepository,
      transactionRepository,
      dateProvider,
      workspaceTimezone,
      cacheProvider,
      {} as CardInvoiceRepository,
    );
  });

  afterEach(() => jest.clearAllMocks());

  it('should return left(AccountNotFoundError) when credit card not found', async () => {
    accountRepository.findById.mockResolvedValue(null);

    const result = await service.execute(makeRequest());
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(AccountNotFoundError);
  });

  it('should return left(InvalidAccountError) when destination is not a credit card', async () => {
    accountRepository.findById.mockResolvedValue(
      makeCheckingAccount({ id: 'acc-src' }),
    );

    const result = await service.execute(
      makeRequest({ creditCardAccountId: 'acc-cc' }),
    );
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(InvalidAccountError);
  });

  it('should return left(CreditCardCycleNotConfiguredError) when the card has no dueDay', async () => {
    accountRepository.findById.mockResolvedValue(
      makeCreditCard({ id: 'acc-cc', dueDay: null }),
    );

    const result = await service.execute(makeRequest());
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(CreditCardCycleNotConfiguredError);
  });

  it('should return left(SourceAndDestinationAccountMustBeDifferentError) when source equals destination', async () => {
    accountRepository.findById.mockResolvedValue(
      makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
    );

    const result = await service.execute(
      makeRequest({ sourceAccountId: 'acc-cc' }),
    );
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(
      SourceAndDestinationAccountMustBeDifferentError,
    );
  });

  it('should return left(AccountNotFoundError) when source account not found', async () => {
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(null);

    const result = await service.execute(makeRequest());
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(AccountNotFoundError);
  });

  it('should return left(CannotPayInvoiceWithCreditCardError) when source is a credit card', async () => {
    const cc2 = CreditCard.create(
      {
        workspaceId: 'ws-1',
        name: 'Another CC',
        timezone: 'UTC',
        creditLimit: 100000n,
        closingDaysBeforeDue: 5,
        dueDay: 20,
      },
      'acc-src',
    );
    if (cc2.isLeft()) throw cc2.value;

    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(cc2.value);

    const result = await service.execute(makeRequest());
    expect(result.isLeft()).toBe(true);
    expect(result.value).toBeInstanceOf(CannotPayInvoiceWithCreditCardError);
  });

  it('should create a TRANSFER transaction and persist on success', async () => {
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
    const lockedSource = makeCheckingAccount({ id: 'acc-src' });
    const lockedCreditCard = makeCreditCard({
      id: 'acc-cc',
      timezone: 'UTC',
      balance: 100000n,
    });
    let deltas: Map<string, bigint> | undefined;
    transactionRepository.createWithBalanceUpdate.mockImplementation(
      (_transaction, applyEffects) => {
        const applied = applyEffects(
          new Map<string, AnyAccount>([
            [lockedSource.id, lockedSource],
            [lockedCreditCard.id, lockedCreditCard],
          ]),
        );
        if (applied.isLeft()) throw applied.value;
        deltas = applied.value;
        return Promise.resolve(right(undefined));
      },
    );

    const result = await service.execute(makeRequest());
    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.type).toBe('TRANSFER');
      expect(result.value.status).toBe(TransactionStatus.COMPLETED);
    }
    expect(deltas?.get('acc-src')).toBe(-1000n);
    expect(deltas?.get('acc-cc')).toBe(-1000n);
    expect(transactionRepository.createWithBalanceUpdate).toHaveBeenCalledTimes(
      1,
    );
    expect(transactionRepository.createWithBalanceUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Function),
      { cause: BalanceMovementCause.INVOICE_PAID, actorId: 'user-1' },
    );
    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:ws-1',
      expect.any(Number),
    );
    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:month:ws-1:2024-08',
      expect.any(Number),
    );
    expect(cacheProvider.delByPattern).not.toHaveBeenCalled();
  });

  it('should bump the payment month and the invoice month', async () => {
    const today = new Date('2024-08-05T12:00:00.000Z');
    dateProvider.now.mockReturnValue(today);
    dateProvider.startOfDay.mockReturnValue(today);
    dateProvider.format.mockImplementation((date: Date, pattern: string) =>
      pattern === 'YYYY-MM' ? date.toISOString().slice(0, 7) : '2024-08-05',
    );
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      right(undefined),
    );

    await service.execute(makeRequest({ month: 7, year: 2024 }));

    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:month:ws-1:2024-07',
      expect.any(Number),
    );
    expect(cacheProvider.incrementCounter).toHaveBeenCalledWith(
      'cache-gen:report:month:ws-1:2024-08',
      expect.any(Number),
    );
  });

  it('should not clear the report cache when persisting fails', async () => {
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      left(new AccountNotFoundError()),
    );

    const result = await service.execute(makeRequest());

    expect(result.isLeft()).toBe(true);
    expect(cacheProvider.delByPattern).not.toHaveBeenCalled();
  });

  it('should date the payment as today when month/year are not provided', async () => {
    const today = new Date('2024-08-05');
    dateProvider.now.mockReturnValue(today);
    dateProvider.startOfDay.mockReturnValue(today);
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      right(undefined),
    );

    const result = await service.execute(makeRequest());
    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.date).toEqual(today);
      expect(result.value.invoicePeriodMonth).toBe(7);
      expect(result.value.invoicePeriodYear).toBe(2024);
    }
  });

  it('should anchor the default invoice on the most recently closed one', async () => {
    const today = new Date('2026-09-02T12:00:00Z');
    dateProvider.now.mockReturnValue(today);
    dateProvider.startOfDay.mockReturnValue(today);
    dateProvider.format.mockReturnValue('2026-09-02');
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({
          id: 'acc-cc',
          timezone: 'UTC',
          balance: 100000n,
          dueDay: 7,
          closingDaysBeforeDue: 7,
        }),
      )
      .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      right(undefined),
    );

    const result = await service.execute(makeRequest());
    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.invoicePeriodMonth).toBe(9);
      expect(result.value.invoicePeriodYear).toBe(2026);
    }
  });

  it('should set invoicePeriod when month/year are provided and use today as the transaction date', async () => {
    const today = new Date('2024-08-05');
    dateProvider.now.mockReturnValue(today);
    dateProvider.startOfDay.mockReturnValue(today);
    accountRepository.findById
      .mockResolvedValueOnce(
        makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
      )
      .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
    transactionRepository.createWithBalanceUpdate.mockResolvedValue(
      right(undefined),
    );

    const result = await service.execute(makeRequest({ month: 7, year: 2024 }));
    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.date).toEqual(today);
      expect(result.value.invoicePeriodMonth).toBe(7);
      expect(result.value.invoicePeriodYear).toBe(2024);
    }
  });

  describe('categoria do pagamento', () => {
    // O DTO trazia esse mesmo UUID como `default`, mas ele era só o ID que o
    // seed tinha gerado no banco de um dev — em qualquer outro ambiente o
    // insert violaria a FK. Agora o ID é contrato: a migration 0013 garante a
    // linha com exatamente esse ID, então usar a constante é seguro e evita uma
    // consulta ao banco em todo pagamento.
    it('should use the credit card system category when none is provided', async () => {
      accountRepository.findById
        .mockResolvedValueOnce(
          makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
        )
        .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
      transactionRepository.createWithBalanceUpdate.mockResolvedValue(
        right(undefined),
      );

      const result = await service.execute(makeRequest());

      expect(result.isRight()).toBe(true);
      if (result.isRight()) {
        expect(result.value.categoryId).toBe(
          SYSTEM_CATEGORY.CREDIT_CARD_PAYMENT.id,
        );
      }
    });

    it('should keep an explicit categoryId when the client provides one', async () => {
      accountRepository.findById
        .mockResolvedValueOnce(
          makeCreditCard({ id: 'acc-cc', timezone: 'UTC', balance: 100000n }),
        )
        .mockResolvedValueOnce(makeCheckingAccount({ id: 'acc-src' }));
      transactionRepository.createWithBalanceUpdate.mockResolvedValue(
        right(undefined),
      );

      const result = await service.execute(
        makeRequest({ categoryId: 'chosen-category' }),
      );

      expect(result.isRight()).toBe(true);
      if (result.isRight()) {
        expect(result.value.categoryId).toBe('chosen-category');
      }
    });
  });
});
