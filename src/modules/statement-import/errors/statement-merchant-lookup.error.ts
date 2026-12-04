export class StatementMerchantLookupError extends Error {
  constructor() {
    super('Não foi possível consultar o histórico de categorias.');
    this.name = 'StatementMerchantLookupError';
  }
}
