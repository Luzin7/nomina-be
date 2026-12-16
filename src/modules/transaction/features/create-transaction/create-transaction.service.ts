import {
  AccountType,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { AnyAccount } from '@modules/account/entities/types';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { CategoryRepository } from '@modules/category/repositories/contracts/CategoryRepository';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { Injectable } from '@nestjs/common';
import { TokenPayloadBase } from '@providers/auth/strategys/jwtStrategy';
import { Service } from '@shared/core/contracts/Service';
import { Either, left, right } from '@shared/core/errors/Either';

import { CategoryNotFoundError } from '@modules/category/errors';
import { AccountNotFoundError } from '@modules/account/errors';
import {
  CreditCardTransferNotAllowedError,
  DestinationAccountRequiredForTransferError,
} from '@modules/transaction/errors';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { CreateTransactionRequest } from './create-transaction.dto';
import { invalidateMonthReads } from '@shared/cache/report-cache';
import { RecurringSuggestionDetectionDispatcher } from '../recurring-suggestions/recurring-suggestion-detection.dispatcher';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { createHash } from 'node:crypto';

type Request = CreateTransactionRequest &
  TokenPayloadBase & { idempotencyKey?: string };

@Injectable()
export class CreateTransactionService implements Service<
  Request,
  Error,
  Transaction
> {
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly categoryRepository: CategoryRepository,
    private readonly transactionRepository: TransactionRepository,
    private readonly dateProvider: DateProvider,
    private readonly workspaceTimezone: GetWorkspaceTimezoneService,
    private readonly redisService: CacheProvider,
    private readonly detectionDispatcher: RecurringSuggestionDetectionDispatcher,
  ) {}

  async execute(request: Request): Promise<Either<Error, Transaction>> {
    const accountsResult = await this.validateAndFetchAccounts(request);
    if (accountsResult.isLeft()) return left(accountsResult.value);

    const categoryResult = await this.resolveCategoryId(request);
    if (categoryResult.isLeft()) return left(categoryResult.value);
    const categoryId = categoryResult.value;

    const { transactionDate, resolvedStatus } = this.resolveDateAndStatus(
      request.date,
      request.status,
      await this.workspaceTimezone.execute(request.workspaceId),
    );

    const transactionOrError = Transaction.create({
      workspaceId: request.workspaceId,
      accountId: request.accountId,
      categoryId,
      destinationAccountId: request.destinationAccountId ?? null,
      title: request.title,
      description: request.description ?? null,
      amount: request.amount,
      date: transactionDate,
      type: request.type,
      status: resolvedStatus,
      recurringId: null,
      createdBy: request.sub,
    });
    if (transactionOrError.isLeft()) return left(transactionOrError.value);
    const transaction = transactionOrError.value;

    const transactionCreationKeyHash = this.transactionCreationKeyHash(request);

    const persisted = await this.transactionRepository.createWithBalanceUpdate(
      transaction,
      (lockedAccounts) => this.applyBalanceEffects(lockedAccounts, transaction),
      {
        actorId: request.sub,
        ...(transactionCreationKeyHash ? { transactionCreationKeyHash } : {}),
      },
    );
    if (persisted.isLeft()) return left(persisted.value);

    await invalidateMonthReads(
      this.redisService,
      request.workspaceId,
      [await this.monthOf(transaction.date, request.workspaceId)],
      'create-transaction',
    );

    this.detectionDispatcher.notify(request.workspaceId);

    return right(transaction);
  }

  private async validateAndFetchAccounts(
    request: Request,
  ): Promise<
    Either<
      Error,
      { account: AnyAccount; destinationAccount: AnyAccount | null }
    >
  > {
    const account = await this.accountRepository.findById(request.accountId);
    if (account?.workspaceId !== request.workspaceId) {
      return left(new UnauthorizedError('Conta origem inválida.'));
    }

    let destinationAccount: AnyAccount | null = null;
    if (request.type === 'TRANSFER') {
      if (!request.destinationAccountId)
        return left(new DestinationAccountRequiredForTransferError());

      destinationAccount = await this.accountRepository.findById(
        request.destinationAccountId,
      );
      if (destinationAccount?.workspaceId !== request.workspaceId) {
        return left(new UnauthorizedError('Conta destino inválida.'));
      }
      if (destinationAccount.type === AccountType.CREDIT_CARD) {
        return left(new CreditCardTransferNotAllowedError());
      }
    }

    return right({ account, destinationAccount });
  }

  private async monthOf(date: Date, workspaceId: string): Promise<string> {
    const timezone = await this.workspaceTimezone.execute(workspaceId);
    return this.dateProvider.format(date, 'YYYY-MM', timezone);
  }

  /**
   * Transferência entre contas próprias não é gasto nem receita, então o
   * usuário não escolhe categoria: cai na categoria de sistema, cujo ID é fixo
   * e conhecido em tempo de compilação — não custa uma consulta ao banco. Nos
   * demais tipos a categoria vem do request e é validada contra o workspace.
   */
  private async resolveCategoryId(
    request: Request,
  ): Promise<Either<Error, string>> {
    if (!request.categoryId) return right(SYSTEM_CATEGORY.TRANSFER.id);

    const category = await this.categoryRepository.findById(request.categoryId);
    if (!category) return left(new CategoryNotFoundError());

    if (category.workspaceId && category.workspaceId !== request.workspaceId) {
      return left(
        new UnauthorizedError('Categoria não pertence ao workspace.'),
      );
    }

    return right(category.id);
  }

  private resolveDateAndStatus(
    date: string,
    status: TransactionStatus | undefined,
    timezone: string,
  ): { transactionDate: Date; resolvedStatus: TransactionStatus } {
    const transactionDate = this.dateProvider.startOfDay(date, timezone);
    const today = this.dateProvider.startOfDay(
      this.dateProvider.now(),
      timezone,
    );

    const resolvedStatus =
      transactionDate > today
        ? TransactionStatus.PENDING
        : (status ?? TransactionStatus.COMPLETED);

    return { transactionDate, resolvedStatus };
  }

  /**
   * Aplica o efeito da transação nas contas travadas pelo repositório e devolve
   * a variação de saldo de cada uma. A conta calcula o novo saldo; aqui só
   * medimos a diferença antes/depois, sem repetir a aritmética da regra.
   */
  private applyBalanceEffects(
    lockedAccounts: Map<string, AnyAccount>,
    transaction: Transaction,
  ): Either<Error, Map<string, bigint>> {
    if (transaction.status !== TransactionStatus.COMPLETED) {
      return right(new Map());
    }

    const account = lockedAccounts.get(transaction.accountId);
    if (!account) {
      return left(new AccountNotFoundError('Conta não encontrada.'));
    }

    const destinationAccount = transaction.destinationAccountId
      ? lockedAccounts.get(transaction.destinationAccountId)
      : null;
    if (transaction.destinationAccountId && !destinationAccount) {
      return left(new AccountNotFoundError('Conta não encontrada.'));
    }

    const balancesBefore = new Map<string, bigint>([
      [account.id, account.balance],
    ]);
    if (destinationAccount) {
      balancesBefore.set(destinationAccount.id, destinationAccount.balance);
    }

    const mutationResult = this.applyEffects(
      account,
      destinationAccount ?? null,
      transaction.type,
      transaction.amount,
    );
    if (mutationResult.isLeft()) return left(mutationResult.value);

    const deltas = new Map<string, bigint>();
    for (const [accountId, balanceBefore] of balancesBefore) {
      const affected = lockedAccounts.get(accountId);
      if (affected) deltas.set(accountId, affected.balance - balanceBefore);
    }

    return right(deltas);
  }

  private applyEffects(
    account: AnyAccount,
    destinationAccount: AnyAccount | null,
    type: keyof typeof TransactionType,
    amount: bigint,
  ): Either<Error, void> {
    if (type === 'EXPENSE') {
      return account.applyExpenseEffect(amount);
    }

    if (type === 'INCOME') {
      return account.applyIncomeEffect(amount);
    }

    if (type === 'TRANSFER' && destinationAccount) {
      const debitResult = account.applyExpenseEffect(amount);
      if (debitResult.isLeft()) return debitResult;

      return destinationAccount.applyIncomeEffect(amount);
    }

    return right(undefined);
  }

  private transactionCreationKeyHash(request: Request): string | undefined {
    if (!request.idempotencyKey) return undefined;
    return createHash('sha256')
      .update(
        JSON.stringify([
          'transaction-create',
          request.workspaceId,
          request.sub,
          request.idempotencyKey,
        ]),
      )
      .digest('hex');
  }
}
