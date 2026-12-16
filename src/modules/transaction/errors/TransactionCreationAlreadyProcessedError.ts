import { ConflictDomainError } from '@shared/core/errors/DomainError';

export class TransactionCreationAlreadyProcessedError extends ConflictDomainError {
  constructor() {
    super('Esta transação já foi criada. Atualize a lista para conferir.');
  }
}
