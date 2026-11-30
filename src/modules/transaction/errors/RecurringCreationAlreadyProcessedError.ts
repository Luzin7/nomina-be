import { ConflictDomainError } from '@shared/core/errors/DomainError';

export class RecurringCreationAlreadyProcessedError extends ConflictDomainError {
  constructor() {
    super('Esta recorrência já foi criada. Atualize a lista para conferir.');
  }
}
