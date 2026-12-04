export class StatementCacheReadGuardError extends Error {
  constructor() {
    super('Não foi possível confirmar a atualização do cache de extratos.');
    this.name = 'StatementCacheReadGuardError';
  }
}
