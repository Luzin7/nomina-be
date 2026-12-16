import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class BatchCategoryTypeMismatchError extends BusinessRuleDomainError {
  constructor() {
    super('A categoria não corresponde ao tipo da transação.');
  }
}
