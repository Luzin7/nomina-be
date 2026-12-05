import {
  HttpException,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type TokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';
import { reportThrottled } from '@shared/cache/report-throttle';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const WORK_TIMEOUT_MS = 18_000;
const IDLE_TIMEOUT_MS = 30_000;
const MAX_JOBS_PER_WORKER = 25;
export const STATEMENT_WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 128,
  maxYoungGenerationSizeMb: 16,
} as const;

export type StatementWorkerRequest = {
  action: 'preview' | 'commit';
  user: TokenPayloadSchema;
  accountId: string;
  raw?: unknown;
  file: Uint8Array;
};

type Pending = {
  id: number;
  request: StatementWorkerRequest;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type WorkerMessage = {
  kind?: string;
  id?: number;
  data?: unknown;
  status?: number;
  body?: string | Record<string, unknown>;
  failure?: 'unexpected';
};

export class StatementWorkerUnavailableException extends ServiceUnavailableException {
  constructor() {
    super('Não foi possível processar o extrato. Tente novamente.');
  }
}

export class StatementWorker implements OnModuleDestroy {
  private worker: Worker | null = null;
  private pending: Pending | null = null;
  private ready = false;
  private stopping = false;
  private closed = false;
  private sequence = 0;
  private completedJobs = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  private readonly logger = new Logger(StatementWorker.name);
  private readonly idleWaiters: Array<() => void> = [];

  constructor(
    private readonly createWorker: () => Worker = () =>
      new Worker(join(__dirname, 'statement-worker-entry.js'), {
        workerData: { nominaStatementWorker: true },
        resourceLimits: STATEMENT_WORKER_RESOURCE_LIMITS,
      }),
  ) {}

  execute(request: StatementWorkerRequest): Promise<unknown> {
    if (this.closed || this.stopping || this.pending)
      return Promise.reject(new StatementWorkerUnavailableException());
    this.clearIdleTimer();
    let worker: Worker;
    try {
      worker = this.worker ?? this.start();
    } catch {
      this.reportFailure('start');
      return Promise.reject(new StatementWorkerUnavailableException());
    }
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      this.pending = {
        id,
        request,
        resolve,
        reject,
        timer: setTimeout(() => this.fail(worker, 'timeout'), WORK_TIMEOUT_MS),
      };
      if (this.ready) this.dispatch(worker);
    });
  }

  whenIdle(): Promise<void> {
    if (!this.pending && !this.stopping) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private notifyIdle(): void {
    if (this.pending || this.stopping) return;
    for (const resolve of this.idleWaiters.splice(0)) resolve();
  }

  private clearIdleTimer(): void {
    if (!this.idleTimer) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private scheduleIdle(worker: Worker): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(
      () => this.fail(worker, 'idle'),
      IDLE_TIMEOUT_MS,
    );
    this.idleTimer.unref();
  }

  private start(): Worker {
    const worker = this.createWorker();
    this.worker = worker;
    this.completedJobs = 0;
    worker.on('message', (message: WorkerMessage) =>
      this.onMessage(worker, message),
    );
    worker.on('error', () => this.fail(worker, 'error'));
    worker.on('exit', () => this.fail(worker, 'exit'));
    return worker;
  }

  private dispatch(worker: Worker): void {
    if (!this.pending) return;
    try {
      worker.postMessage({ ...this.pending.request, id: this.pending.id });
    } catch {
      this.fail(worker, 'dispatch');
    }
  }

  private onMessage(worker: Worker, message: WorkerMessage): void {
    if (worker !== this.worker || this.stopping) return;
    if (!message || typeof message !== 'object') {
      this.fail(worker, 'invalid-message');
      return;
    }
    if (message.kind === 'ready') {
      if (this.ready) return;
      this.ready = true;
      this.dispatch(worker);
      return;
    }
    if (!this.pending || message.id !== this.pending.id) return;
    if (
      ('status' in message &&
        (typeof message.status !== 'number' ||
          !Number.isInteger(message.status) ||
          message.status < 400 ||
          message.status > 599)) ||
      (!('status' in message) && !('data' in message))
    ) {
      this.fail(worker, 'invalid-message');
      return;
    }
    const pending = this.pending;
    this.pending = null;
    clearTimeout(pending.timer);
    this.completedJobs++;
    if (this.completedJobs >= MAX_JOBS_PER_WORKER) this.fail(worker, 'recycle');
    if (this.completedJobs < MAX_JOBS_PER_WORKER) this.scheduleIdle(worker);
    this.notifyIdle();
    if (message.failure === 'unexpected') this.reportFailure('execution');
    if (message.status && message.status >= 400 && message.status <= 599) {
      pending.reject(
        new HttpException(
          message.body ?? 'Não foi possível processar o extrato.',
          message.status,
        ),
      );
      return;
    }
    pending.resolve(message.data);
  }

  private reportFailure(reason: string): void {
    this.logger.error(`statement-import worker failure reason=${reason}`);
    reportThrottled(
      'statement-import:worker',
      new StatementWorkerUnavailableException(),
      {
        extra: { reason },
      },
    );
  }

  private fail(worker: Worker, reason: string): void {
    if (worker !== this.worker || this.stopping) return;
    if (!this.closed && reason !== 'idle' && reason !== 'recycle')
      this.reportFailure(reason);
    this.clearIdleTimer();
    this.ready = false;
    this.stopping = true;
    const pending = this.pending;
    this.pending = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new StatementWorkerUnavailableException());
    }
    worker
      .terminate()
      .catch(() => undefined)
      .finally(() => {
        if (this.worker === worker) this.worker = null;
        this.stopping = false;
        this.notifyIdle();
      });
  }

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    const worker = this.worker;
    if (!worker) return;
    this.fail(worker, 'shutdown');
    await this.whenIdle();
  }
}
