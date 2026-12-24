import { TransactionStatus, TransactionType } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { AnyAccount } from '@modules/account/entities/types';
import { AccountNotFoundError } from '@modules/account/errors';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { CategoryNotFoundError } from '@modules/category/errors';
import {
  ShoppingCategoryRequiredError,
  ShoppingCheckoutAlreadyExistsError,
  ShoppingCheckoutConflictError,
  ShoppingCheckoutPersistenceError,
  ShoppingExistingTransactionInvalidError,
  ShoppingProductNotFoundError,
  ShoppingPurchasedMonthMismatchError,
} from '@modules/shopping/errors';
import {
  ExistingTransactionRef,
  PersistShoppingCheckoutInput,
  PersistShoppingItemInput,
  ShoppingCheckoutDetailRecord,
  ShoppingRepository,
} from '@modules/shopping/repositories/contracts/ShoppingRepository';
import {
  SHOPPING_TRANSACTION_TITLE,
  lineTotal,
  normalizeName,
  payloadHash,
  sumLineTotals,
} from '@modules/shopping/shopping';
import type { CheckoutInput } from '@modules/shopping/shopping.dto';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { TransactionCreationAlreadyProcessedError } from '@modules/transaction/errors/TransactionCreationAlreadyProcessedError';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Injectable } from '@nestjs/common';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { invalidateMonthReads } from '@shared/cache/report-cache';
import { Service } from '@shared/core/contracts/Service';
import { DomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { createHash } from 'node:crypto';

export type CreateShoppingCheckoutRequest = CheckoutInput & {
  workspaceId: string;
  sub: string;
};

interface ResolveConflictInput {
  workspaceId: string;
  clientCheckoutId: string;
  hash: string;
  fallback: Error;
}

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const checkoutKeyHashOf = (
  workspaceId: string,
  clientCheckoutId: string,
): string =>
  createHash('sha256')
    .update(
      JSON.stringify(['shopping-checkout', workspaceId, clientCheckoutId]),
    )
    .digest('hex');

const isValidExistingTransaction = (
  transaction: ExistingTransactionRef | null,
  accountId: string,
  totalPaidCents: number,
): transaction is ExistingTransactionRef =>
  transaction !== null &&
  transaction.type === TransactionType.EXPENSE &&
  transaction.status === TransactionStatus.COMPLETED &&
  transaction.affectsBalance &&
  transaction.accountId === accountId &&
  transaction.amount === BigInt(totalPaidCents);

@Injectable()
export class CreateShoppingCheckoutService implements Service<
  CreateShoppingCheckoutRequest,
  Error,
  ShoppingCheckoutDetailRecord
> {
  constructor(
    private readonly shoppingRepository: ShoppingRepository,
    private readonly accountRepository: AccountRepository,
    private readonly transactionRepository: TransactionRepository,
    private readonly workspaceTimezone: GetWorkspaceTimezoneService,
    private readonly dateProvider: DateProvider,
    private readonly cache: CacheProvider,
  ) {}

  async execute(
    request: CreateShoppingCheckoutRequest,
  ): Promise<Either<Error, ShoppingCheckoutDetailRecord>> {
    const hash = payloadHash(request);
    const existing = await this.checkExisting(
      request.workspaceId,
      request.clientCheckoutId,
      hash,
    );
    if (existing) return existing;

    const prepared = await this.prepareCheckoutInput(request, hash);
    if (prepared.isLeft()) return left(prepared.value);

    const { supermercadoCategoryId, persistBase, timezone } = prepared.value;

    if (request.existingTransactionId) {
      return this.attachToExistingTransaction(
        request.existingTransactionId,
        persistBase,
        timezone,
      );
    }

    return this.createWithNewTransaction({
      request,
      supermercadoCategoryId,
      persistBase,
      hash,
    });
  }

  private async checkExisting(
    workspaceId: string,
    clientCheckoutId: string,
    hash: string,
  ): Promise<Either<Error, ShoppingCheckoutDetailRecord> | null> {
    const existing = await this.shoppingRepository.findCheckoutByClientId(
      workspaceId,
      clientCheckoutId,
    );
    if (!existing) return null;
    if (existing.payloadHash !== hash) {
      return left(new ShoppingCheckoutConflictError());
    }
    return right(existing);
  }

  private async resolveConflictOrReplay({
    workspaceId,
    clientCheckoutId,
    hash,
    fallback,
  }: ResolveConflictInput): Promise<
    Either<Error, ShoppingCheckoutDetailRecord>
  > {
    const existing = await this.checkExisting(
      workspaceId,
      clientCheckoutId,
      hash,
    );
    return existing ?? left(fallback);
  }

  private async prepareCheckoutInput(
    request: CreateShoppingCheckoutRequest,
    hash: string,
  ): Promise<
    Either<
      Error,
      {
        timezone: string;
        supermercadoCategoryId: string;
        persistBase: Omit<PersistShoppingCheckoutInput, 'transactionId'>;
      }
    >
  > {
    const accountValid = await this.validateAccount(
      request.workspaceId,
      request.accountId,
    );
    if (accountValid.isLeft()) return left(accountValid.value);

    const timezone = await this.workspaceTimezone.execute(request.workspaceId);
    const purchasedAt = DATE_ONLY_PATTERN.test(request.purchasedAt)
      ? this.dateProvider.startOfDay(request.purchasedAt, timezone)
      : new Date(request.purchasedAt);
    const purchasedMonth = this.dateProvider.format(
      purchasedAt,
      'YYYY-MM',
      timezone,
    );
    if (purchasedMonth !== request.monthKey) {
      return left(new ShoppingPurchasedMonthMismatchError());
    }

    const supermercado =
      await this.shoppingRepository.findRootSupermercadoCategory(
        request.workspaceId,
      );
    if (!supermercado) return left(new ShoppingCategoryRequiredError());

    const itemsResult = await this.buildPersistItems(request, supermercado.id);
    if (itemsResult.isLeft()) return left(itemsResult.value);

    const itemsSumCents = sumLineTotals(request.items);

    return right({
      timezone,
      supermercadoCategoryId: supermercado.id,
      persistBase: {
        workspaceId: request.workspaceId,
        monthKey: request.monthKey,
        tripTitle: `Mercado ${request.monthKey}`,
        clientCheckoutId: request.clientCheckoutId,
        payloadHash: hash,
        accountId: request.accountId,
        purchasedAt,
        itemsSumCents,
        totalPaidCents: request.totalPaidCents,
        adjustmentCents: request.totalPaidCents - itemsSumCents,
        createdBy: request.sub,
        items: itemsResult.value,
      },
    });
  }

  private async validateAccount(
    workspaceId: string,
    accountId: string,
  ): Promise<Either<Error, void>> {
    const account = await this.accountRepository.findById(accountId);
    if (account?.workspaceId !== workspaceId) {
      return left(new UnauthorizedError('Conta origem inválida.'));
    }
    return right(undefined);
  }

  private async buildPersistItems(
    request: CreateShoppingCheckoutRequest,
    fallbackCategoryId: string,
  ): Promise<Either<Error, PersistShoppingItemInput[]>> {
    const categoryIds = [
      ...new Set(
        request.items
          .map((item) => item.categoryId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const productIds = [
      ...new Set(
        request.items
          .map((item) => item.productId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const [categories, products] = await Promise.all([
      this.shoppingRepository.findCategoriesByIds(
        request.workspaceId,
        categoryIds,
      ),
      this.shoppingRepository.findProductsByIds(
        request.workspaceId,
        productIds,
      ),
    ]);

    if (categories.length !== categoryIds.length) {
      return left(new CategoryNotFoundError());
    }
    if (products.length !== productIds.length) {
      return left(new ShoppingProductNotFoundError());
    }

    return right(
      request.items.map((item) => ({
        productId: item.productId ?? null,
        name: item.name,
        normalizedName: normalizeName(item.name),
        categoryId: item.categoryId ?? fallbackCategoryId,
        explicitCategory: Boolean(item.categoryId),
        quantityMilli: item.quantityMilli,
        unit: item.unit,
        unitPriceCents: item.unitPriceCents ?? null,
        lineTotalCents: lineTotal(item),
      })),
    );
  }

  private async attachToExistingTransaction(
    existingTransactionId: string,
    persistBase: Omit<PersistShoppingCheckoutInput, 'transactionId'>,
    timezone: string,
  ): Promise<Either<Error, ShoppingCheckoutDetailRecord>> {
    try {
      const checkout = await this.shoppingRepository.runCheckoutTransaction(
        async () => {
          const existing = await this.shoppingRepository.findCheckoutByClientId(
            persistBase.workspaceId,
            persistBase.clientCheckoutId,
          );
          if (existing) throw new ShoppingCheckoutAlreadyExistsError();

          const transaction =
            await this.shoppingRepository.findExistingTransactionForAttach(
              persistBase.workspaceId,
              persistBase.accountId,
              existingTransactionId,
            );
          if (
            !isValidExistingTransaction(
              transaction,
              persistBase.accountId,
              persistBase.totalPaidCents,
            )
          ) {
            throw new ShoppingExistingTransactionInvalidError();
          }

          const transactionMonth = this.dateProvider.format(
            transaction.date,
            'YYYY-MM',
            timezone,
          );
          if (transactionMonth !== persistBase.monthKey) {
            throw new ShoppingPurchasedMonthMismatchError(
              'A data da transação não corresponde ao mês da compra.',
            );
          }

          return this.shoppingRepository.persistCheckoutRecord({
            ...persistBase,
            transactionId: existingTransactionId,
          });
        },
      );

      return right(checkout);
    } catch (error) {
      if (error instanceof ShoppingCheckoutAlreadyExistsError) {
        return this.resolveConflictOrReplay({
          workspaceId: persistBase.workspaceId,
          clientCheckoutId: persistBase.clientCheckoutId,
          hash: persistBase.payloadHash,
          fallback: error,
        });
      }
      if (error instanceof DomainError) return left(error);
      throw error;
    }
  }

  private async createWithNewTransaction(params: {
    request: CreateShoppingCheckoutRequest;
    supermercadoCategoryId: string;
    persistBase: Omit<PersistShoppingCheckoutInput, 'transactionId'>;
    hash: string;
  }): Promise<Either<Error, ShoppingCheckoutDetailRecord>> {
    const { request, supermercadoCategoryId, persistBase, hash } = params;

    const transactionOrError = Transaction.create({
      workspaceId: request.workspaceId,
      accountId: request.accountId,
      categoryId: supermercadoCategoryId,
      title: SHOPPING_TRANSACTION_TITLE,
      amount: BigInt(request.totalPaidCents),
      date: persistBase.purchasedAt,
      type: TransactionType.EXPENSE,
      status: TransactionStatus.COMPLETED,
      createdBy: request.sub,
    });
    if (transactionOrError.isLeft()) return left(transactionOrError.value);

    const transaction = transactionOrError.value;
    let created: ShoppingCheckoutDetailRecord | null = null;

    const persisted = await this.transactionRepository.createWithBalanceUpdate(
      transaction,
      (lockedAccounts) => this.applyExpenseEffect(lockedAccounts, transaction),
      {
        actorId: request.sub,
        transactionCreationKeyHash: checkoutKeyHashOf(
          request.workspaceId,
          request.clientCheckoutId,
        ),
        validate: async (lockedAccounts) => {
          const account = lockedAccounts.get(request.accountId);
          if (account?.workspaceId !== request.workspaceId) {
            return left(new UnauthorizedError('Conta origem inválida.'));
          }
          const existing = await this.shoppingRepository.findCheckoutByClientId(
            request.workspaceId,
            request.clientCheckoutId,
          );
          if (existing) return left(new ShoppingCheckoutAlreadyExistsError());
          return right(undefined);
        },
        afterPersist: async (transactionId) => {
          created = await this.shoppingRepository.persistCheckoutRecord({
            ...persistBase,
            transactionId,
          });
        },
      },
    );

    if (persisted.isLeft()) {
      const error = persisted.value;
      if (
        error instanceof TransactionCreationAlreadyProcessedError ||
        error instanceof ShoppingCheckoutAlreadyExistsError
      ) {
        return this.resolveConflictOrReplay({
          workspaceId: request.workspaceId,
          clientCheckoutId: request.clientCheckoutId,
          hash,
          fallback: error,
        });
      }
      return left(error);
    }

    if (!created) return left(new ShoppingCheckoutPersistenceError());

    await invalidateMonthReads(
      this.cache,
      request.workspaceId,
      [request.monthKey],
      'create-shopping-checkout',
    );

    return right(created);
  }

  private applyExpenseEffect(
    lockedAccounts: Map<string, AnyAccount>,
    transaction: Transaction,
  ): Either<Error, Map<string, bigint>> {
    const account = lockedAccounts.get(transaction.accountId);
    if (!account) {
      return left(new AccountNotFoundError('Conta não encontrada.'));
    }

    const balanceBefore = account.balance;
    const result = account.applyExpenseEffect(transaction.amount);
    if (result.isLeft()) return left(result.value);

    return right(new Map([[account.id, account.balance - balanceBefore]]));
  }
}
