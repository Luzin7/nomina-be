import { StatementAdmission } from './statement-admission';

describe('StatementAdmission', () => {
  it('admits one operation, queues three and refuses further work', async () => {
    const admission = new StatementAdmission();
    const first = await admission.acquire();
    const secondPromise = admission.acquire();
    const thirdPromise = admission.acquire();
    const fourthPromise = admission.acquire();
    await expect(admission.acquire()).rejects.toMatchObject({
      status: 503,
      response: { code: 'STATEMENT_IMPORT_BUSY' },
    });
    first.release();
    const second = await secondPromise;
    second.release();
    const third = await thirdPromise;
    third.release();
    const fourth = await fourthPromise;
    fourth.release();
  });

  it('removes an aborted queued request without releasing the running slot', async () => {
    const admission = new StatementAdmission();
    const first = await admission.acquire();
    const controller = new AbortController();
    const aborted = admission.acquire(controller.signal);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({
      name: 'StatementAdmissionCancelledError',
    });
    const queued = admission.acquire();
    first.release();
    const second = await queued;
    second.release();
  });

  it('does not release the next operation twice', async () => {
    const admission = new StatementAdmission();
    const first = await admission.acquire();
    const secondPromise = admission.acquire();
    const thirdPromise = admission.acquire();
    first.release();
    const second = await secondPromise;
    first.release();
    let entered = false;
    thirdPromise.then(() => {
      entered = true;
    });
    await Promise.resolve();
    expect(entered).toBe(false);
    second.release();
    const third = await thirdPromise;
    third.release();
  });
  it('expires a waiting request and leaves the running operation intact', async () => {
    jest.useFakeTimers();
    try {
      const admission = new StatementAdmission();
      const first = await admission.acquire();
      const waiting = admission.acquire();
      const rejected = expect(waiting).rejects.toMatchObject({ status: 503 });
      jest.advanceTimersByTime(5_000);
      await rejected;
      first.release();
      const next = await admission.acquire();
      next.release();
    } finally {
      jest.useRealTimers();
    }
  });
});
