export class UnsafePushEndpointError extends Error {
  constructor() {
    super('Destino de notificação não permitido.');
  }
}
