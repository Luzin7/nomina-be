import { ConflictDomainError } from '@shared/core/errors/DomainError';

export class InvoicePaymentAlreadyProcessedError extends ConflictDomainError {
  constructor() {
    super('Este pagamento já foi processado. Atualize a fatura para conferir.');
  }
}
