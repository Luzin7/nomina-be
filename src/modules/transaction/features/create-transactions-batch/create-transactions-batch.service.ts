import { AccountNotFoundError } from '@modules/account/errors';
import { CategoryNotFoundError } from '@modules/category/errors';
import {
  AccountType,
  TransactionStatus,
  TransactionType,
} from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { AnyAccount } from '@modules/account/entities/types';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { Category } from '@modules/category/entities/Category';
import { CategoryRepository } from '@modules/category/repositories/contracts/CategoryRepository';
import { Transaction } from '@modules/transaction/entities/Transaction';
import { BatchCategoryTypeMismatchError } from '@modules/transaction/errors/BatchCategoryTypeMismatchError';
import { CreditCardTransferNotAllowedError } from '@modules/transaction/errors';
import { CreateTransactionsBatchRequest } from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.dto';
import { RecurringSuggestionDetectionDispatcher } from '@modules/transaction/features/recurring-suggestions/recurring-suggestion-detection.dispatcher';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import {
  CategoryResolution,
  ResolveCategorySuggestionService,
} from '@modules/transaction/services/resolve-category-suggestion.service';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Injectable } from '@nestjs/common';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { invalidateMonthReads } from '@shared/cache/report-cache';
import { Either, left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { createHash, randomUUID } from 'node:crypto';

type Request = Omit<CreateTransactionsBatchRequest, 'skipBalanceUpdate'> & {
  skipBalanceUpdate?: boolean;
  workspaceId: string;
  sub: string;
  idempotencyKey: string;
};
type Resolution =
  | CategoryResolution
  | { categoryId: string; confidence: 'high'; source: 'explicit' };

@Injectable()
export class CreateTransactionsBatchService {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly categories: CategoryRepository,
    private readonly transactions: TransactionRepository,
    private readonly suggestions: ResolveCategorySuggestionService,
    private readonly dates: DateProvider,
    private readonly timezone: GetWorkspaceTimezoneService,
    private readonly cache: CacheProvider,
    private readonly detection: RecurringSuggestionDetectionDispatcher,
  ) {}

  async execute(request: Request): Promise<
    Either<
      Error,
      {
        transactions: Transaction[];
        categoryResolutions: Resolution[];
        skippedDuplicatesCount: number;
      }
    >
  > {
    const validation = await this.validate(request);
    if (validation.isLeft()) return left(validation.value);
    const missing = request.items.filter(
      (item) => !item.categoryId || item.type === TransactionType.TRANSFER,
    );
    const inferred = await this.suggestions.execute(
      request.workspaceId,
      missing,
    );
    if (inferred.isLeft()) return left(inferred.value);
    let index = 0;
    const resolutions: Resolution[] = request.items.map((item) =>
      item.categoryId && item.type !== TransactionType.TRANSFER
        ? {
            categoryId: item.categoryId,
            confidence: 'high',
            source: 'explicit',
          }
        : inferred.value[index++],
    );
    const timezone = await this.timezone.execute(request.workspaceId);
    const today = this.dates.startOfDay(this.dates.now(), timezone);
    const transactions: Transaction[] = [];
    for (const [i, item] of request.items.entries()) {
      const date = this.dates.startOfDay(item.date, timezone);
      const transaction = Transaction.create(
        {
          ...item,
          affectsBalance: !request.skipBalanceUpdate,
          workspaceId: request.workspaceId,
          categoryId: resolutions[i].categoryId,
          destinationAccountId: item.destinationAccountId ?? null,
          description: item.description ?? null,
          createdBy: request.sub,
          date,
          status:
            date > today
              ? TransactionStatus.PENDING
              : (item.status ?? TransactionStatus.COMPLETED),
        },
        randomUUID(),
      );
      if (transaction.isLeft()) return left(transaction.value);
      transactions.push(transaction.value);
    }
    const keyHash = createHash('sha256')
      .update(
        JSON.stringify([
          'transaction-batch',
          request.workspaceId,
          request.sub,
          request.idempotencyKey,
        ]),
      )
      .digest('hex');
    const persisted = await this.transactions.createBatchWithBalanceUpdate({
      transactions,
      keyHash,
      workspaceId: request.workspaceId,
      actorId: request.sub,
    });
    if (persisted.isLeft()) return left(persisted.value);
    const insertedIds = new Set(persisted.value);
    const inserted = transactions.filter((item) => insertedIds.has(item.id));
    const insertedResolutions = resolutions.filter((_resolution, index) =>
      insertedIds.has(transactions[index].id),
    );
    const months = [
      ...new Set(
        inserted.map((item) =>
          this.dates.format(item.date, 'YYYY-MM', timezone),
        ),
      ),
    ];
    if (inserted.length)
      await invalidateMonthReads(
        this.cache,
        request.workspaceId,
        months,
        'create-transaction-batch',
      );
    if (inserted.length) this.detection.notify(request.workspaceId);
    return right({
      transactions: inserted,
      categoryResolutions: insertedResolutions,
      skippedDuplicatesCount: transactions.length - inserted.length,
    });
  }

  private async accountError(id: string): Promise<Error> {
    const account = await this.accounts.findById(id);
    if (!account) return new AccountNotFoundError();
    return new UnauthorizedError('Conta inválida.');
  }

  private async validate(request: Request): Promise<Either<Error, void>> {
    const accounts = await this.accounts.findAllByWorkspaceId(
      request.workspaceId,
    );
    const explicit = [
      ...new Set(
        request.items
          .filter(
            (item) => item.categoryId && item.type !== TransactionType.TRANSFER,
          )
          .map((item) => item.categoryId!),
      ),
    ];
    const categories = explicit.length
      ? await this.categories.findManyByIds(explicit)
      : [];
    for (const item of request.items) {
      const accountCheck = await this.validateItemAccounts(item, accounts);
      if (accountCheck.isLeft()) return accountCheck;
      const categoryCheck = this.validateItemCategory(
        item,
        categories,
        request.workspaceId,
      );
      if (categoryCheck.isLeft()) return categoryCheck;
    }
    return right(undefined);
  }

  private async validateItemAccounts(
    item: Request['items'][number],
    accounts: AnyAccount[],
  ): Promise<Either<Error, void>> {
    if (!accounts.some((value) => value.id === item.accountId))
      return left(await this.accountError(item.accountId));
    if (!item.destinationAccountId) return right(undefined);
    const destination = accounts.find(
      (value) => value.id === item.destinationAccountId,
    );
    if (!destination)
      return left(await this.accountError(item.destinationAccountId));
    if (
      item.type === TransactionType.TRANSFER &&
      destination.type === AccountType.CREDIT_CARD
    )
      return left(new CreditCardTransferNotAllowedError());
    return right(undefined);
  }

  private validateItemCategory(
    item: Request['items'][number],
    categories: Category[],
    workspaceId: string,
  ): Either<Error, void> {
    if (!item.categoryId || item.type === TransactionType.TRANSFER)
      return right(undefined);
    const category = categories.find((value) => value.id === item.categoryId);
    if (!category) return left(new CategoryNotFoundError());
    if (category.workspaceId !== workspaceId || category.isHidden)
      return left(new UnauthorizedError('Categoria inválida.'));
    if (category.type !== item.type)
      return left(new BatchCategoryTypeMismatchError());
    return right(undefined);
  }
}
