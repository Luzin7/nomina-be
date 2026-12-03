export class InvalidStatementValueError extends Error {
  constructor() {
    super('O extrato contém um valor ou data inválidos.');
    this.name = 'InvalidStatementValueError';
  }
}
