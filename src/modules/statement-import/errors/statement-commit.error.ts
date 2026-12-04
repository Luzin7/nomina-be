import {
  BusinessRuleDomainError,
  ConflictDomainError,
  ServiceUnavailableDomainError,
} from '@shared/core/errors/DomainError';

export class StatementBatchStateError extends ConflictDomainError {
  constructor() {
    super('A prévia expirou ou não está disponível. Gere outra prévia.');
  }
}

export class StatementBalanceChangedError extends ConflictDomainError {
  constructor() {
    super('O saldo da conta mudou. Confira a prévia novamente.');
  }
}

export class StatementRowDecisionError extends BusinessRuleDomainError {
  constructor() {
    super('Confira os lançamentos selecionados antes de importar.');
  }
}

export class StatementPreviewChangedError extends ConflictDomainError {
  constructor() {
    super('Os lançamentos relacionados mudaram. Confira a prévia novamente.');
  }
}

export class StatementDuplicateRowError extends ConflictDomainError {
  constructor() {
    super(
      'Há lançamentos com mesma data e valor já processados. Confira a prévia antes de ignorar qualquer linha.',
    );
  }
}

export class StatementHistoricalBalanceUnsupportedError extends BusinessRuleDomainError {
  constructor() {
    super(
      'Importar histórico mantendo o saldo atual ainda não está disponível.',
    );
  }
}

export class StatementFutureDateError extends BusinessRuleDomainError {
  constructor() {
    super(
      'O extrato contém lançamento futuro selecionado. Confira a data ou deixe esse item de fora.',
    );
  }
}

export class StatementPaymentReviewError extends BusinessRuleDomainError {
  constructor() {
    super(
      'Pode ser uma transferência ou pagamento de fatura. Confirme que é uma receita ou despesa comum antes de importar.',
    );
  }
}

export class StatementCommitUnavailableError extends ServiceUnavailableDomainError {
  constructor() {
    super(
      'Não foi possível confirmar a importação. Tente novamente com o mesmo arquivo; os lançamentos não serão duplicados.',
    );
  }
}
