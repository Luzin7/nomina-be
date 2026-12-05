import { EventEmitter } from 'node:events';
import { ExecutionContext } from '@nestjs/common';
import { StatementAdmission } from './statement-admission';
import { StatementAdmissionGuard } from './statement-admission.guard';
import { StatementWorker } from './statement-worker';

function requestContext() {
  const request = Object.assign(new EventEmitter(), { aborted: false });
  const response = Object.assign(new EventEmitter(), { destroyed: false });
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  return { context, request, response };
}

describe('StatementAdmissionGuard', () => {
  it('holds admission until the response ends', async () => {
    const guard = new StatementAdmissionGuard(new StatementAdmission(), {
      whenIdle: () => Promise.resolve(),
    } as StatementWorker);
    const first = requestContext();
    const second = requestContext();
    await expect(guard.canActivate(first.context)).resolves.toBe(true);
    let admitted = false;
    const pending = guard.canActivate(second.context).then((result) => {
      admitted = result;
    });
    await Promise.resolve();
    expect(admitted).toBe(false);
    first.response.emit('finish');
    await pending;
    expect(admitted).toBe(true);
    second.response.emit('finish');
  });

  it('removes a waiting request when the client disconnects', async () => {
    const guard = new StatementAdmissionGuard(new StatementAdmission(), {
      whenIdle: () => Promise.resolve(),
    } as StatementWorker);
    const first = requestContext();
    const second = requestContext();
    await guard.canActivate(first.context);
    const pending = guard.canActivate(second.context);
    second.request.emit('aborted');
    await expect(pending).rejects.toMatchObject({ status: 503 });
    first.response.emit('finish');
  });
  it('retains capacity when a client disconnects during worker execution', async () => {
    let finish = () => {};
    const idle = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = { whenIdle: () => idle } as StatementWorker;
    const guard = new StatementAdmissionGuard(new StatementAdmission(), worker);
    const first = requestContext();
    const second = requestContext();
    await guard.canActivate(first.context);
    first.response.emit('close');
    let admitted = false;
    const pending = guard.canActivate(second.context).then(() => {
      admitted = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(admitted).toBe(false);
    finish();
    await pending;
    expect(admitted).toBe(true);
    second.response.emit('finish');
  });
});
