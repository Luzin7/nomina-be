import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class UnsupportedStatementAccountError extends BusinessRuleDomainError {
  constructor() {
    super('Escolha uma conta corrente para importar este extrato.');
  }
}
