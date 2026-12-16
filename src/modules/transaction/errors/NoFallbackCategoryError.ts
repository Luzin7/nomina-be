import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class NoFallbackCategoryError extends BusinessRuleDomainError {
  constructor() {
    super('Não há categoria disponível para este tipo de transação.');
  }
}
