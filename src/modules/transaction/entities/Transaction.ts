import { TransactionStatus, TransactionType } from '@constants/enums';
import { AggregateRoot } from '@shared/core/Entities/AggregateRoot';
import { Either, left, right } from '@shared/core/errors/Either';
import { Optional } from '@shared/core/types/Optional';
import {
  DateRequiredError,
  DestinationAccountRequiredForTransferError,
  InvalidAmountError,
  MissingCategoryError,
  SourceAndDestinationAccountMustBeDifferentError,
  TitleRequiredError,
  TransactionAlreadyCompletedError,
  TransactionAlreadyPendingError,
  TypeRequiredError,
} from '../errors';

export type BalanceEffectKind = 'expense' | 'income';

export interface TransactionBalanceEffect {
  accountId: string;
  amount: bigint;
  kind: BalanceEffectKind;
}

function invertKind(kind: BalanceEffectKind): BalanceEffectKind {
  return kind === 'expense' ? 'income' : 'expense';
}

export interface TransactionProps {
  workspaceId: string;
  externalId: string | null;
  affectsBalance: boolean;
  accountId: string;
  categoryId: string;
  destinationAccountId: string | null;
  title: string;
  description: string | null;
  amount: bigint;
  date: Date;
  type: keyof typeof TransactionType;
  status: TransactionStatus;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  recurringId: string | null;
  invoicePeriodMonth: number | null;
  invoicePeriodYear: number | null;
  createdBy: string | null;
  createdByName?: string | null;
  createdAt: Date;
  updatedAt: Date | null;
}

export class Transaction extends AggregateRoot<TransactionProps> {
  private constructor(props: TransactionProps, id?: string) {
    super(props, id);
  }

  static create(
    props: Optional<
      TransactionProps,
      | 'externalId'
      | 'affectsBalance'
      | 'createdAt'
      | 'updatedAt'
      | 'status'
      | 'recurringId'
      | 'description'
      | 'destinationAccountId'
      | 'installmentGroupId'
      | 'installmentNumber'
      | 'installmentCount'
      | 'invoicePeriodMonth'
      | 'invoicePeriodYear'
      | 'createdBy'
      | 'createdByName'
    >,
    id?: string,
  ): Either<Error, Transaction> {
    if (props.amount <= 0n) {
      return left(new InvalidAmountError());
    }

    if (!props.title || props.title.trim() === '') {
      return left(new TitleRequiredError());
    }

    if (!props.categoryId) {
      return left(new MissingCategoryError());
    }

    if (!props.date) {
      return left(new DateRequiredError());
    }

    if (!props.type) {
      return left(new TypeRequiredError());
    }

    if (props.type === 'TRANSFER') {
      if (!props.destinationAccountId) {
        return left(new DestinationAccountRequiredForTransferError());
      }
      if (props.destinationAccountId === props.accountId) {
        return left(new SourceAndDestinationAccountMustBeDifferentError());
      }
    }

    const status =
      props.status ??
      (props.date > new Date()
        ? TransactionStatus.PENDING
        : TransactionStatus.COMPLETED);

    const transactionProps: TransactionProps = {
      ...props,
      externalId: props.externalId ?? null,
      affectsBalance: props.affectsBalance ?? true,
      categoryId: props.categoryId,
      destinationAccountId: props.destinationAccountId ?? null,
      description: props.description ?? null,
      createdAt: props.createdAt ?? new Date(),
      updatedAt: props.updatedAt ?? null,
      status,
      recurringId: props.recurringId ?? null,
      installmentGroupId: props.installmentGroupId ?? null,
      installmentNumber: props.installmentNumber ?? null,
      installmentCount: props.installmentCount ?? null,
      invoicePeriodMonth: props.invoicePeriodMonth ?? null,
      invoicePeriodYear: props.invoicePeriodYear ?? null,
      createdBy: props.createdBy ?? null,
      createdByName: props.createdByName ?? null,
    };

    return right(new Transaction(transactionProps, id));
  }

  static restore(props: TransactionProps, id?: string): Transaction {
    return new Transaction(props, id);
  }

  get externalId(): string | null {
    return this.props.externalId;
  }

  get affectsBalance(): boolean {
    return this.props.affectsBalance;
  }

  get workspaceId(): string {
    return this.props.workspaceId;
  }

  get accountId(): string {
    return this.props.accountId;
  }

  get categoryId(): string {
    return this.props.categoryId;
  }

  get destinationAccountId(): string | null {
    return this.props.destinationAccountId;
  }

  get title(): string {
    return this.props.title;
  }

  get description(): string | null {
    return this.props.description;
  }

  get amount(): bigint {
    return this.props.amount;
  }

  get amountDecimal(): number {
    return Number(this.props.amount) / 100;
  }

  get date(): Date {
    return this.props.date;
  }

  get type(): keyof typeof TransactionType {
    return this.props.type;
  }

  get status(): TransactionStatus {
    return this.props.status;
  }

  get recurringId(): string | null {
    return this.props.recurringId;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date | null {
    return this.props.updatedAt;
  }

  get installmentGroupId(): string | null {
    return this.props.installmentGroupId;
  }

  get installmentNumber(): number | null {
    return this.props.installmentNumber;
  }

  get installmentCount(): number | null {
    return this.props.installmentCount;
  }

  get invoicePeriodMonth(): number | null {
    return this.props.invoicePeriodMonth;
  }

  get invoicePeriodYear(): number | null {
    return this.props.invoicePeriodYear;
  }

  get createdBy(): string | null {
    return this.props.createdBy;
  }

  get createdByName(): string | null {
    return this.props.createdByName ?? null;
  }

  /**
   * Reflete a intenção de corrigir os dados básicos de uma transação em uma única operação.
   */
  public updateDetails(
    title: string,
    description: string | null,
  ): Either<Error, void> {
    if (!title || title.trim() === '') {
      return left(new TitleRequiredError());
    }
    this.props.title = title;
    this.props.description = description;
    this.touch();
    return right(undefined);
  }

  /**
   * Alterar o valor não é apenas mudar um número, exige validação da regra de negócio.
   */
  public correctAmount(newAmount: bigint): Either<Error, void> {
    if (newAmount <= 0n) {
      return left(new InvalidAmountError());
    }
    this.props.amount = newAmount;
    this.touch();
    return right(undefined);
  }

  /**
   * Reclassificação financeira tem semântica própria.
   */
  public reclassify(newCategoryId: string): void {
    this.props.categoryId = newCategoryId;
    this.touch();
  }

  /**
   * A data pode impactar o status. Se remarcada para o futuro, volta para PENDING.
   */
  public reschedule(newDate: Date): Either<Error, void> {
    if (!newDate) {
      return left(new DateRequiredError());
    }
    this.props.date = newDate;

    if (
      newDate > new Date() &&
      this.props.status === TransactionStatus.COMPLETED
    ) {
      this.props.status = TransactionStatus.PENDING;
    }

    this.touch();
    return right(undefined);
  }

  /**
   * Operações de ciclo de vida do status da transação.
   */
  public complete(): Either<Error, void> {
    if (this.props.status === TransactionStatus.COMPLETED) {
      return left(new TransactionAlreadyCompletedError());
    }
    this.props.status = TransactionStatus.COMPLETED;
    this.touch();
    return right(undefined);
  }

  private touch(): void {
    this.props.updatedAt = new Date();
  }

  public markAsPending(): Either<Error, void> {
    if (this.props.status === TransactionStatus.PENDING) {
      return left(new TransactionAlreadyPendingError());
    }
    this.props.status = TransactionStatus.PENDING;
    this.touch();
    return right(undefined);
  }

  /**
   * Efeito de saldo de sair de um status e entrar no atual. Quem já confirmou a
   * transição informa o status anterior e recebe a variação das contas.
   */
  public balanceEffectsFrom(
    previousStatus: TransactionStatus,
  ): TransactionBalanceEffect[] {
    const previous = Transaction.restore(
      { ...this.props, status: previousStatus },
      this.id,
    );

    return [...previous.revertedBalanceEffects(), ...this.balanceEffects()];
  }

  /**
   * Efeito que uma transação concluída provoca nas contas envolvidas. Quem
   * persiste aplica cada efeito no saldo da conta, sem recalcular o valor: a
   * direção (débito/crédito) é regra desta transação, o quanto cada conta muda
   * é regra da conta.
   */
  public balanceEffects(): TransactionBalanceEffect[] {
    return this.resolveBalanceEffects(false);
  }

  /**
   * Efeito inverso, usado para desfazer uma transação já concluída.
   */
  public revertedBalanceEffects(): TransactionBalanceEffect[] {
    return this.resolveBalanceEffects(true);
  }

  private resolveBalanceEffects(reverted: boolean): TransactionBalanceEffect[] {
    if (
      !this.props.affectsBalance ||
      this.props.status !== TransactionStatus.COMPLETED
    )
      return [];

    const sourceKind: BalanceEffectKind =
      this.props.type === TransactionType.INCOME ? 'income' : 'expense';

    const effects = [
      this.buildEffect(this.props.accountId, sourceKind, reverted),
    ];

    if (
      this.props.type === TransactionType.TRANSFER &&
      this.props.destinationAccountId
    ) {
      effects.push(
        this.buildEffect(this.props.destinationAccountId, 'income', reverted),
      );
    }

    return effects;
  }

  private buildEffect(
    accountId: string,
    kind: BalanceEffectKind,
    reverted: boolean,
  ): TransactionBalanceEffect {
    return {
      accountId,
      amount: this.props.amount,
      kind: reverted ? invertKind(kind) : kind,
    };
  }
}
