import { BalanceMovementCause, TransactionStatus } from '@constants/enums';
import { CacheProvider } from '@infra/cache/contracts/CacheProvider';
import { CreditCard } from '@modules/account/entities/CreditCardAccount';
import { AnyAccount } from '@modules/account/entities/types';
import {
  AccountNotFoundError,
  CreditCardCycleNotConfiguredError,
  InvalidAccountError,
  PaymentExceedsInvoiceBalanceError,
} from '@modules/account/errors';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { CardInvoiceRepository } from '@modules/account/repositories/contracts/CardInvoiceRepository';
import { InvoiceCalendar } from '@modules/account/valueObjects/InvoiceCalendar';
import { cardInvoiceWindowOf } from '@modules/account/valueObjects/CardInvoiceWindow';
import { buildInvoiceStatementFromTotals } from '@modules/account/valueObjects/InvoiceStatement';
import { SYSTEM_CATEGORY } from '@modules/category/constants/system-categories';
import { Transaction } from '@modules/transaction/entities/Transaction';
import {
  CannotPayInvoiceWithCreditCardError,
  SourceAndDestinationAccountMustBeDifferentError,
} from '@modules/transaction/errors';
import { InsufficientSourceBalanceError } from '@modules/transaction/errors/InsufficientSourceBalanceError';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { Injectable } from '@nestjs/common';
import { TokenPayloadBase } from '@providers/auth/strategys/jwtStrategy';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { Service } from '@shared/core/contracts/Service';
import { invalidateMonthReads } from '@shared/cache/report-cache';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Either, left, right } from '@shared/core/errors/Either';
import { PayCreditCardInvoiceRequest } from './pay-credit-card-invoice.dto';
import { createHash } from 'node:crypto';

type Request = PayCreditCardInvoiceRequest &
  TokenPayloadBase & {
    creditCardAccountId: string;
    automated?: true;
    idempotencyKey?: string;
    requireSufficientSourceBalance?: boolean;
    onPersisted?: (transactionId: string) => Promise<void>;
  };

@Injectable()
export class PayCreditCardInvoiceService implements Service<
  Request,
  Error,
  Transaction
> {
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly transactionRepository: TransactionRepository,
    private readonly dateProvider: DateProvider,
    private readonly workspaceTimezone: GetWorkspaceTimezoneService,
    private readonly cacheProvider: CacheProvider,
    private readonly cardInvoiceRepository: CardInvoiceRepository,
  ) {}

  private async validateSourceAccount({
    sourceAccountId,
    workspaceId,
  }: Request): Promise<Either<Error, AnyAccount>> {
    const sourceAccount =
      await this.accountRepository.findById(sourceAccountId);
    if (sourceAccount?.workspaceId !== workspaceId) {
      return left(new AccountNotFoundError('Conta de origem não encontrada.'));
    }
    if (sourceAccount instanceof CreditCard) {
      return left(new CannotPayInvoiceWithCreditCardError());
    }

    return right(sourceAccount);
  }

  private async validateDestinationAccount({
    creditCardAccountId,
    workspaceId,
    sourceAccountId,
  }: Request): Promise<Either<Error, CreditCard>> {
    const creditCardAccount =
      await this.accountRepository.findById(creditCardAccountId);
    if (creditCardAccount?.workspaceId !== workspaceId) {
      return left(new AccountNotFoundError());
    }
    if (sourceAccountId === creditCardAccountId) {
      return left(new SourceAndDestinationAccountMustBeDifferentError());
    }
    if (!(creditCardAccount instanceof CreditCard)) {
      return left(
        new InvalidAccountError(
          'A conta de destino deve ser um cartão de crédito.',
        ),
      );
    }

    return right(creditCardAccount);
  }

  async execute(props: Request): Promise<Either<Error, Transaction>> {
    const creditCardAccountOrError =
      await this.validateDestinationAccount(props);
    if (creditCardAccountOrError.isLeft())
      return left(creditCardAccountOrError.value);
    const creditCardAccount = creditCardAccountOrError.value;
    const dueDay = creditCardAccount.dueDay;
    if (dueDay === null) return left(new CreditCardCycleNotConfiguredError());

    const sourceAccountOrError = await this.validateSourceAccount(props);
    if (sourceAccountOrError.isLeft()) return left(sourceAccountOrError.value);

    const amountBigInt = BigInt(props.amount);
    const now = this.dateProvider.now();
    const workspaceTimeZone = await this.workspaceTimezone.execute(
      props.workspaceId,
    );
    const today = this.dateProvider.startOfDay(now, workspaceTimeZone);
    const paidAt = this.dateProvider.format(
      now,
      'DD/MM/YYYY - HH:mm:ss',
      workspaceTimeZone,
    );

    const invoiceKey = `${props.year}-${String(props.month).padStart(2, '0')}`;

    const transactionOrError = Transaction.create({
      workspaceId: props.workspaceId,
      accountId: props.sourceAccountId,
      destinationAccountId: props.creditCardAccountId,
      categoryId: props.categoryId ?? SYSTEM_CATEGORY.CREDIT_CARD_PAYMENT.id,
      title: `Pagamento de Fatura ${creditCardAccount.name} (${invoiceKey})`,
      description:
        props.description ??
        `Pagamento da fatura: ${creditCardAccount.name} - (${invoiceKey}) - ${paidAt}`,
      amount: amountBigInt,
      date: today,
      type: 'TRANSFER',
      status: TransactionStatus.COMPLETED,
      invoicePeriodMonth: Number(invoiceKey.slice(5, 7)),
      invoicePeriodYear: Number(invoiceKey.slice(0, 4)),
      createdBy: props.automated ? null : props.sub,
    });

    if (transactionOrError.isLeft()) return left(transactionOrError.value);
    const transaction = transactionOrError.value;
    const localToday = this.dateProvider.format(
      now,
      'YYYY-MM-DD',
      workspaceTimeZone,
    );

    const persisted = await this.transactionRepository.createWithBalanceUpdate(
      transaction,
      (lockedAccounts) => this.applyPaymentEffects(lockedAccounts, transaction),
      {
        cause: BalanceMovementCause.INVOICE_PAID,
        actorId: props.sub,
        ...(props.idempotencyKey
          ? {
              invoicePaymentKeyHash: createHash('sha256')
                .update(
                  JSON.stringify([
                    'invoice-payment',
                    props.workspaceId,
                    props.sub,
                    props.idempotencyKey,
                  ]),
                )
                .digest('hex'),
            }
          : {}),
        validate: (accounts) =>
          this.validateInvoiceAmount({
            accounts,
            transaction,
            invoiceKey,
            today: localToday,
            timezone: workspaceTimeZone,
            requireSufficientSourceBalance:
              props.requireSufficientSourceBalance,
          }),
        ...(props.onPersisted ? { afterPersist: props.onPersisted } : {}),
      },
    );
    if (persisted.isLeft()) return left(persisted.value);

    await invalidateMonthReads(
      this.cacheProvider,
      props.workspaceId,
      await this.touchedMonths(transaction.date, invoiceKey, props.workspaceId),
      'pay-credit-card-invoice',
    );

    return right(transaction);
  }

  private async validateInvoiceAmount({
    accounts,
    transaction,
    invoiceKey,
    today,
    timezone,
    requireSufficientSourceBalance,
  }: {
    accounts: Map<string, AnyAccount>;
    transaction: Transaction;
    invoiceKey: string;
    today: string;
    timezone: string;
    requireSufficientSourceBalance?: boolean;
  }): Promise<Either<Error, void>> {
    if (requireSufficientSourceBalance) {
      const source = accounts.get(transaction.accountId);
      if (!source) {
        return left(
          new AccountNotFoundError('Conta de origem não encontrada.'),
        );
      }
      if (source.balance < transaction.amount) {
        return left(new InsufficientSourceBalanceError(source.balance));
      }
    }

    const card =
      transaction.destinationAccountId &&
      accounts.get(transaction.destinationAccountId);
    if (!(card instanceof CreditCard)) return left(new AccountNotFoundError());
    if (card.dueDay === null)
      return left(new CreditCardCycleNotConfiguredError());

    const calendar = new InvoiceCalendar({
      dueDay: card.dueDay,
      closingDaysBeforeDue: card.closingDaysBeforeDue,
    });
    const window = cardInvoiceWindowOf({
      card,
      calendar,
      key: invoiceKey,
      today,
      timezone,
    });
    const [totals] = await this.cardInvoiceRepository.findTotals(
      transaction.workspaceId,
      [window],
    );
    if (
      transaction.amount > buildInvoiceStatementFromTotals(totals).remaining
    ) {
      return left(new PaymentExceedsInvoiceBalanceError());
    }
    return right(undefined);
  }

  private async touchedMonths(
    paymentDate: Date,
    invoiceKey: string,
    workspaceId: string,
  ): Promise<string[]> {
    const timezone = await this.workspaceTimezone.execute(workspaceId);

    return [
      ...new Set([
        this.dateProvider.format(paymentDate, 'YYYY-MM', timezone),
        invoiceKey,
      ]),
    ];
  }

  /**
   * Debita a origem e abate a fatura nas contas travadas pelo repositório.
   * Devolve a variação de cada conta: quem decide o valor é a regra da conta.
   */
  private applyPaymentEffects(
    lockedAccounts: Map<string, AnyAccount>,
    transaction: Transaction,
  ): Either<Error, Map<string, bigint>> {
    const sourceAccount = lockedAccounts.get(transaction.accountId);
    if (!sourceAccount) {
      return left(new AccountNotFoundError('Conta de origem não encontrada.'));
    }

    const creditCardAccount = transaction.destinationAccountId
      ? lockedAccounts.get(transaction.destinationAccountId)
      : undefined;
    if (!creditCardAccount) return left(new AccountNotFoundError());
    if (!(creditCardAccount instanceof CreditCard)) {
      return left(
        new InvalidAccountError(
          'A conta de destino deve ser um cartão de crédito.',
        ),
      );
    }

    const sourceBalanceBefore = sourceAccount.balance;
    const creditCardBalanceBefore = creditCardAccount.balance;

    const debitResult = sourceAccount.debit(transaction.amount);
    if (debitResult.isLeft()) return left(debitResult.value);

    const paymentResult = creditCardAccount.payInvoice(transaction.amount);
    if (paymentResult.isLeft()) return left(paymentResult.value);

    return right(
      new Map([
        [sourceAccount.id, sourceAccount.balance - sourceBalanceBefore],
        [
          creditCardAccount.id,
          creditCardAccount.balance - creditCardBalanceBefore,
        ],
      ]),
    );
  }
}
