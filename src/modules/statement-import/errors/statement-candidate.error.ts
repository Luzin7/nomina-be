import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class StatementCandidateLimitError extends BusinessRuleDomainError {
  constructor() {
    super(
      'Há muitos lançamentos para conferir neste período. Tente um extrato menor.',
    );
  }
}

export class InvalidStatementCandidateError extends BusinessRuleDomainError {
  constructor() {
    super('Não foi possível conferir os lançamentos existentes com segurança.');
  }
}
