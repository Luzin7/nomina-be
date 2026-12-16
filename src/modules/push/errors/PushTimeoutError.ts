export class PushTimeoutError extends Error {
  constructor() {
    super('Tempo de envio de notificação esgotado.');
  }
}
