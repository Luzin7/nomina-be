export class StatementCacheInvalidationError extends Error {
  constructor() {
    super(
      'Não foi possível atualizar os dados em cache após importar o extrato.',
    );
    this.name = 'StatementCacheInvalidationError';
  }
}
