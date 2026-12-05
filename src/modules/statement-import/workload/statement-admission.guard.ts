import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request, Response } from 'express';
import {
  StatementAdmission,
  StatementAdmissionCancelledError,
  StatementCapacityExceededException,
} from './statement-admission';
import { StatementWorker } from './statement-worker';

@Injectable()
export class StatementAdmissionGuard implements CanActivate {
  constructor(
    private readonly admission: StatementAdmission,
    private readonly worker: StatementWorker,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    request.once('aborted', abort);
    response.once('close', abort);
    if (request.aborted) cancellation.abort();
    try {
      const lease = await this.admission.acquire(cancellation.signal);
      if (request.aborted || response.destroyed) {
        lease.release();
        throw new StatementCapacityExceededException();
      }
      const release = () => {
        this.worker.whenIdle().then(lease.release, lease.release);
      };
      response.once('finish', release);
      response.once('close', release);
      return true;
    } catch (error) {
      if (error instanceof StatementAdmissionCancelledError)
        throw new StatementCapacityExceededException();
      throw error;
    } finally {
      request.removeListener('aborted', abort);
      response.removeListener('close', abort);
    }
  }
}
