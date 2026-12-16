import { ConflictDomainError } from '@shared/core/errors/DomainError';

export class BatchCreationAlreadyProcessedError extends ConflictDomainError {
  constructor() {
    super('Este lote já foi processado.');
  }
}
