import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';

export class InsufficientSourceBalanceError extends BusinessRuleDomainError {
  readonly available: bigint;

  constructor(available: bigint) {
    super('Saldo insuficiente na conta de origem.');
    this.available = available;
  }
}
