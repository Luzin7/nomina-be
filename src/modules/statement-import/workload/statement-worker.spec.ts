import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { UserRole } from '@constants/enums';
import { StatementWorker } from './statement-worker';

const request = {
  action: 'preview' as const,
  user: { sub: 'user', workspaceId: 'workspace', role: UserRole.USER },
  accountId: 'account',
  file: Buffer.from('ofx'),
};

function fakeWorker() {
  return Object.assign(new EventEmitter(), {
    postMessage: jest.fn(),
    terminate: jest.fn().mockResolvedValue(1),
  });
}

describe('StatementWorker', () => {
  it('waits for startup, handles the response, and keeps the worker for another request', async () => {
    const thread = fakeWorker();
    const worker = new StatementWorker(() => thread as unknown as Worker);
    const result = worker.execute(request);
    expect(thread.postMessage).not.toHaveBeenCalled();
    thread.emit('message', { kind: 'ready' });
    expect(thread.postMessage).toHaveBeenCalledTimes(1);
    thread.emit('message', { id: 1, data: { data: { bank: 'inter' } } });
    await expect(result).resolves.toEqual({ data: { bank: 'inter' } });
    const next = worker.execute(request);
    thread.emit('message', { id: 2, data: { data: { bank: 'nubank' } } });
    await expect(next).resolves.toEqual({ data: { bank: 'nubank' } });
    await worker.onModuleDestroy();
  });

  it('rejects simultaneous jobs rather than running a second import', async () => {
    const thread = fakeWorker();
    const worker = new StatementWorker(() => thread as unknown as Worker);
    const first = worker.execute(request);
    await expect(worker.execute(request)).rejects.toMatchObject({
      status: 503,
    });
    thread.emit('message', { kind: 'ready' });
    thread.emit('message', { id: 1, data: { data: {} } });
    await first;
    await worker.onModuleDestroy();
  });

  it('returns an unavailable error on crash and starts a fresh worker next time', async () => {
    const firstThread = fakeWorker();
    const secondThread = fakeWorker();
    const factory = jest
      .fn()
      .mockReturnValueOnce(firstThread)
      .mockReturnValueOnce(secondThread);
    const worker = new StatementWorker(factory as () => Worker);
    const first = worker.execute(request);
    firstThread.emit('exit', 1);
    await expect(first).rejects.toMatchObject({ status: 503 });
    const second = worker.execute(request);
    secondThread.emit('message', { kind: 'ready' });
    secondThread.emit('message', { id: 2, data: { data: {} } });
    await expect(second).resolves.toEqual({ data: {} });
    expect(factory).toHaveBeenCalledTimes(2);
    await worker.onModuleDestroy();
  });
  it('waits for an active job before reporting the worker idle', async () => {
    const thread = fakeWorker();
    const worker = new StatementWorker(() => thread as unknown as Worker);
    const job = worker.execute(request);
    let idle = false;
    worker.whenIdle().then(() => {
      idle = true;
    });
    await Promise.resolve();
    expect(idle).toBe(false);
    thread.emit('message', { kind: 'ready' });
    thread.emit('message', { id: 1, data: { data: {} } });
    await job;
    await Promise.resolve();
    expect(idle).toBe(true);
    await worker.onModuleDestroy();
  });

  it('keeps the slot occupied until a timed-out worker has terminated', async () => {
    jest.useFakeTimers();
    try {
      const thread = fakeWorker();
      let terminated: (value: number) => void = () => {};
      thread.terminate.mockReturnValue(
        new Promise<number>((resolve) => {
          terminated = resolve;
        }),
      );
      const worker = new StatementWorker(() => thread as unknown as Worker);
      const job = worker.execute(request);
      const failure = expect(job).rejects.toMatchObject({ status: 503 });
      jest.advanceTimersByTime(18_000);
      await failure;
      let idle = false;
      worker.whenIdle().then(() => {
        idle = true;
      });
      await Promise.resolve();
      expect(idle).toBe(false);
      terminated(1);
      await new Promise((resolve) =>
        jest
          .requireActual<typeof import('node:timers')>('node:timers')
          .setImmediate(resolve),
      );
      expect(idle).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
  it('forwards an expected HTTP error without restarting the worker', async () => {
    const thread = fakeWorker();
    const worker = new StatementWorker(() => thread as unknown as Worker);
    const job = worker.execute(request);
    thread.emit('message', { kind: 'ready' });
    thread.emit('message', {
      id: 1,
      status: 422,
      body: { message: 'Arquivo inválido' },
    });
    await expect(job).rejects.toMatchObject({ status: 422 });
    expect(thread.terminate).not.toHaveBeenCalled();
    await worker.onModuleDestroy();
  });

  it('stops an idle worker and starts a new one for a later request', async () => {
    jest.useFakeTimers();
    try {
      const first = fakeWorker();
      const second = fakeWorker();
      const factory = jest
        .fn()
        .mockReturnValueOnce(first)
        .mockReturnValueOnce(second);
      const worker = new StatementWorker(factory as () => Worker);
      const result = worker.execute(request);
      first.emit('message', { kind: 'ready' });
      first.emit('message', { id: 1, data: { data: {} } });
      await result;
      jest.advanceTimersByTime(30_000);
      await worker.whenIdle();
      expect(first.terminate).toHaveBeenCalledTimes(1);
      const next = worker.execute(request);
      second.emit('message', { kind: 'ready' });
      second.emit('message', { id: 2, data: { data: {} } });
      await next;
      await worker.onModuleDestroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('recycles a long-lived worker after a bounded number of jobs', async () => {
    const thread = fakeWorker();
    const worker = new StatementWorker(() => thread as unknown as Worker);
    for (let id = 1; id <= 25; id++) {
      const result = worker.execute(request);
      if (id === 1) thread.emit('message', { kind: 'ready' });
      thread.emit('message', { id, data: { data: {} } });
      await result;
    }
    await worker.whenIdle();
    expect(thread.terminate).toHaveBeenCalledTimes(1);
    await worker.onModuleDestroy();
  });
});
