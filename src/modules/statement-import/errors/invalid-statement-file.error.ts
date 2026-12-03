export class InvalidStatementFileError extends Error {
  constructor() {
    super('Não foi possível ler este extrato OFX.');
    this.name = 'InvalidStatementFileError';
  }
}
