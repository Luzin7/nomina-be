import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class InvalidStatementFileError extends BusinessRuleDomainError {
  constructor() {
    super('Não foi possível ler este extrato OFX.');
  }
}
