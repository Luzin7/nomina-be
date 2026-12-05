import { ServiceUnavailableException } from '@nestjs/common';

const MAX_WAITING = 3;
const WAIT_TIMEOUT_MS = 5_000;

type Lease = { release(): void };
type Waiter = {
  resolve: (lease: Lease) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort: () => void;
  timer: NodeJS.Timeout;
};

export class StatementCapacityExceededException extends ServiceUnavailableException {
  constructor() {
    super({
      statusCode: 503,
      message:
        'Há outra importação em andamento. Tente novamente em instantes.',
      error: 'Service Unavailable',
      code: 'STATEMENT_IMPORT_BUSY',
    });
  }
}

export class StatementAdmissionCancelledError extends Error {
  constructor() {
    super('Statement request cancelled');
    this.name = 'StatementAdmissionCancelledError';
  }
}

export class StatementAdmission {
  private active = false;
  private readonly waiting: Waiter[] = [];

  acquire(signal?: AbortSignal): Promise<Lease> {
    if (signal?.aborted)
      return Promise.reject(new StatementAdmissionCancelledError());
    if (!this.active) {
      this.active = true;
      return Promise.resolve(this.lease());
    }
    if (this.waiting.length >= MAX_WAITING)
      return Promise.reject(new StatementCapacityExceededException());
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        signal,
        onAbort: () =>
          this.remove(waiter, new StatementAdmissionCancelledError()),
        timer: setTimeout(
          () => this.remove(waiter, new StatementCapacityExceededException()),
          WAIT_TIMEOUT_MS,
        ),
      };
      this.waiting.push(waiter);
      signal?.addEventListener('abort', waiter.onAbort, { once: true });
    });
  }

  private remove(waiter: Waiter, error: Error): void {
    const index = this.waiting.indexOf(waiter);
    if (index < 0) return;
    this.waiting.splice(index, 1);
    this.cleanup(waiter);
    waiter.reject(error);
  }

  private cleanup(waiter: Waiter): void {
    clearTimeout(waiter.timer);
    waiter.signal?.removeEventListener('abort', waiter.onAbort);
  }

  private lease(): Lease {
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        const next = this.waiting.shift();
        if (!next) {
          this.active = false;
          return;
        }
        this.cleanup(next);
        next.resolve(this.lease());
      },
    };
  }
}
