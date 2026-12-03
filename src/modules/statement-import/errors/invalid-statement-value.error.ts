import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class InvalidStatementValueError extends BusinessRuleDomainError {
  constructor() {
    super('O extrato contém um valor ou data inválidos.');
  }
}
