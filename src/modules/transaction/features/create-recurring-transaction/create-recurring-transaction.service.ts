import { RecurrenceFrequency, TransactionStatus } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { CategoryNotFoundError } from '@modules/category/errors';
import { CategoryRepository } from '@modules/category/repositories/contracts/CategoryRepository';
import { RecurringTransaction } from '@modules/transaction/entities/RecurringTransaction';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { createHash, randomUUID } from 'node:crypto';
import {
  CreditCardTransferNotAllowedError,
  StartDateCannotBeTodayOrPastError,
  FirstOccurrenceMustBeTodayError,
} from '@modules/transaction/errors';
import { RecurringTransactionRepository } from '@modules/transaction/repositories/contracts/RecurringTransactionRepository';
import { Injectable } from '@nestjs/common';
import { TokenPayloadBase } from '@providers/auth/strategys/jwtStrategy';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { Service } from '@shared/core/contracts/Service';
import { DomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { calculateInstallmentEndDate } from '@utils/installmentSchedule';
import { MoneyUtils } from '@utils/MoneyUtils';
import { CreateRecurringTransactionRequest } from './create-recurring-transaction.dto';
import {
  invalidateLedgerReads,
  invalidateMonthReads,
} from '@shared/cache/report-cache';

type Request = CreateRecurringTransactionRequest &
  TokenPayloadBase & { idempotencyKey?: string };

@Injectable()
export class CreateRecurringTransactionService implements Service<
  Request,
  Error,
  RecurringTransaction
> {
  constructor(
    private readonly recurringRepository: RecurringTransactionRepository,
    private readonly accountRepository: AccountRepository,
    private readonly categoryRepository: CategoryRepository,
    private readonly dateProvider: DateProvider,
    private readonly redisService: CacheProvider,
    private readonly transactionRepository: TransactionRepository,
    private readonly workspaceTimezone: GetWorkspaceTimezoneService,
  ) {}

  async execute(
    request: Request,
  ): Promise<Either<Error, RecurringTransaction>> {
    const result = await this.executeDetailed(request);
    if (result.isLeft()) return left(result.value);
    return right(result.value.recurring);
  }

  async executeDetailed(
    request: Request,
  ): Promise<
    Either<
      Error,
      { recurring: RecurringTransaction; firstTransaction: Transaction | null }
    >
  > {
    const {
      workspaceId,
      accountId,
      categoryId,
      destinationAccountId,
      startDate,
      endDate,
    } = request;

    const account = await this.accountRepository.findById(accountId);
    if (account?.workspaceId !== workspaceId) {
      return left(new UnauthorizedError());
    }

    const destinationError = await this.validateDestinationAccount(
      destinationAccountId,
      workspaceId,
    );
    if (destinationError) return left(destinationError);

    const categoryResult = await this.resolveCategoryId(
      categoryId,
      workspaceId,
    );
    if (categoryResult.isLeft()) return left(categoryResult.value);
    const resolvedCategoryId = categoryResult.value;

    const workspaceTz = await this.workspaceTimezone.execute(workspaceId);
    const start = this.dateProvider.startOfDay(startDate, workspaceTz);
    const now = this.dateProvider.now();
    const today = this.dateProvider.startOfDay(now, workspaceTz);

    if (start <= today) {
      return left(new StartDateCannotBeTodayOrPastError());
    }

    if (
      request.firstOccurrenceDate &&
      (request.amount === undefined ||
        request.firstOccurrenceDate !==
          this.dateProvider.format(now, 'YYYY-MM-DD', workspaceTz))
    )
      return left(new FirstOccurrenceMustBeTodayError());

    const { amount, end, installmentCount } = this.resolveAmountAndEndDate(
      request,
      start,
      endDate,
      workspaceTz,
    );

    const recurringOrError = RecurringTransaction.create(
      {
        workspaceId,
        accountId,
        destinationAccountId: destinationAccountId ?? null,
        title: request.title,
        description: request.description ?? null,
        categoryId: resolvedCategoryId,
        amount,
        frequency: request.frequency as RecurrenceFrequency,
        interval: request.interval,
        installmentCount,
        type: request.type,
        startDate: start,
        endDate: end,
        active: request.active,
      },
      randomUUID(),
    );

    if (recurringOrError.isLeft()) {
      return left(recurringOrError.value);
    }

    const recurring = recurringOrError.value;
    const firstResult = await this.persistRecurring({
      request,
      recurring,
      today,
      timezone: workspaceTz,
    });
    if (firstResult.isLeft()) return left(firstResult.value);
    const firstTransaction = firstResult.value;

    if (firstTransaction) {
      await invalidateMonthReads(
        this.redisService,
        workspaceId,
        [
          this.dateProvider.format(
            firstTransaction.date,
            'YYYY-MM',
            workspaceTz,
          ),
        ],
        'create-recurring-transaction',
      );
      return right({ recurring, firstTransaction });
    }

    await invalidateLedgerReads(
      this.redisService,
      workspaceId,
      'create-recurring-transaction',
    );

    return right({ recurring, firstTransaction });
  }

  private async persistRecurring({
    request,
    recurring,
    today,
    timezone,
  }: {
    request: Request;
    recurring: RecurringTransaction;
    today: Date;
    timezone: string;
  }): Promise<Either<Error, Transaction | null>> {
    const recurringCreationKeyHash = this.recurringCreationKeyHash(request);
    if (!request.firstOccurrenceDate) {
      try {
        await this.recurringRepository.create(
          recurring,
          recurringCreationKeyHash ? { recurringCreationKeyHash } : undefined,
        );
        return right(null);
      } catch (error) {
        if (error instanceof DomainError) return left(error);
        throw error;
      }
    }
    const firstDate = this.dateProvider.startOfDay(
      request.firstOccurrenceDate,
      timezone,
    );
    const first = Transaction.create(
      {
        workspaceId: request.workspaceId,
        accountId: request.accountId,
        categoryId: recurring.categoryId,
        destinationAccountId: request.destinationAccountId ?? null,
        title: request.title,
        description: request.description ?? null,
        amount: recurring.amount,
        date: firstDate,
        type: request.type,
        status:
          firstDate > today
            ? TransactionStatus.PENDING
            : TransactionStatus.COMPLETED,
        recurringId: recurring.id,
        createdBy: request.sub,
      },
      randomUUID(),
    );
    if (first.isLeft()) return left(first.value);
    const persisted = await this.transactionRepository.createInstallmentPlan(
      { recurring, firstInstallment: first.value },
      {
        actorId: request.sub,
        ...(recurringCreationKeyHash ? { recurringCreationKeyHash } : {}),
      },
    );
    if (persisted.isLeft()) return left(persisted.value);
    return right(first.value);
  }

  private recurringCreationKeyHash(request: Request): string | undefined {
    if (!request.idempotencyKey) return undefined;
    return createHash('sha256')
      .update(
        JSON.stringify([
          'recurring-create',
          request.workspaceId,
          request.sub,
          request.idempotencyKey,
        ]),
      )
      .digest('hex');
  }

  private async validateDestinationAccount(
    destinationAccountId: string | null | undefined,
    workspaceId: string,
  ): Promise<Error | null> {
    if (!destinationAccountId) return null;

    const destAccount =
      await this.accountRepository.findById(destinationAccountId);
    if (destAccount?.workspaceId !== workspaceId) {
      return new UnauthorizedError();
    }
    if (destAccount instanceof CreditCard) {
      return new CreditCardTransferNotAllowedError();
    }

    return null;
  }

  /**
   * Sem `categoryId` a recorrência é uma transferência: o backend atribui a
   * categoria de sistema. Ver create-transaction.service.ts.
   */
  private async resolveCategoryId(
    categoryId: string | null | undefined,
    workspaceId: string,
  ): Promise<Either<Error, string>> {
    if (!categoryId) {
      return right(SYSTEM_CATEGORY.TRANSFER.id);
    }

    const category = await this.categoryRepository.findById(categoryId);
    if (!category) return left(new CategoryNotFoundError());

    const isGlobalCategory = !category.workspaceId;
    const belongsToWorkspace = category.workspaceId === workspaceId;

    if (!isGlobalCategory && !belongsToWorkspace) {
      return left(
        new UnauthorizedError('Você não tem acesso a esta categoria.'),
      );
    }

    return right(category.id);
  }

  private resolveAmountAndEndDate(
    request: Request,
    start: Date,
    endDate: string | null | undefined,
    timezone: string,
  ): { amount: bigint; end: Date | null; installmentCount: number | null } {
    const isTotalAmountMode = request.amount === undefined;

    if (isTotalAmountMode) {
      const amount = MoneyUtils.splitIntoInstallments(
        request.totalAmount!,
        request.installments!,
      );
      const end = calculateInstallmentEndDate(
        {
          startDate: start,
          frequency: request.frequency as RecurrenceFrequency,
          interval: request.interval,
          installments: request.installments!,
          timezone,
        },
        this.dateProvider,
      );
      return { amount, end, installmentCount: request.installments! };
    }

    return {
      amount: request.amount!,
      end: this.resolveManualEndDate(endDate, timezone),
      installmentCount: null,
    };
  }

  private resolveManualEndDate(
    endDate: string | null | undefined,
    timezone: string,
  ): Date | null {
    if (!endDate) return null;
    return this.dateProvider.startOfDay(endDate, timezone);
  }
}
