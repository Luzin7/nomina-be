import { Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common/interfaces/features/arguments-host.interface';
import { SentryExceptionCaptured } from '@sentry/nestjs';
import { Request, Response } from 'express';

const POSTGRES_TIMEOUT_CODES = ['55P03', '57014', '40P01'];
const MAX_CAUSE_DEPTH = 5;

const BODY_ERROR_STATUS = new Map<string, number>([
  ['entity.too.large', 413],
  ['parameters.too.many', 413],
  ['entity.parse.failed', 400],
  ['request.aborted', 400],
  ['request.size.invalid', 400],
  ['querystring.parse.rangeError', 400],
  ['entity.verify.failed', 403],
  ['charset.unsupported', 415],
  ['encoding.unsupported', 415],
]);

function bodyErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return;
  if ('status' in error && error.status === 413) return 413;
  if ('statusCode' in error && error.statusCode === 413) return 413;
  if ('type' in error && typeof error.type === 'string') {
    return BODY_ERROR_STATUS.get(error.type);
  }
}

function bodyErrorMessage(statusCode: number): string {
  if (statusCode === 403) return 'Falha na verificação da requisição.';
  if (statusCode === 413) {
    return 'O conteúdo enviado excede o limite permitido.';
  }
  return 'O conteúdo da requisição é inválido.';
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionsFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (exception instanceof HttpException) {
      this.logCauseChain(exception);
      const status = exception.getStatus();
      response.status(status).json(exception.getResponse());
      return;
    }

    const statusCode = bodyErrorStatus(exception);
    if (statusCode !== undefined) {
      response.status(statusCode).json({
        statusCode,
        message: bodyErrorMessage(statusCode),
        path: request.path ?? request.url,
      });
      return;
    }

    this.handleUnexpected(exception, host);
  }

  @SentryExceptionCaptured()
  private handleUnexpected(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    this.logCauseChain(exception);

    if (this.isPostgresTimeout(exception)) {
      response.status(503).json({
        statusCode: 503,
        message: 'Service temporarily unavailable',
        path: request.url,
      });
      return;
    }

    response.status(500).json({
      statusCode: 500,
      message: 'Internal server error',
      path: request.url,
    });
  }

  private isPostgresTimeout(exception: unknown): boolean {
    let current: unknown = exception;

    for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
      if (!(current instanceof Error)) return false;

      const { code } = current as Error & { code?: unknown };
      if (typeof code === 'string' && POSTGRES_TIMEOUT_CODES.includes(code)) {
        return true;
      }

      current = current.cause;
    }

    return false;
  }

  private logCauseChain(exception: unknown): void {
    let current: unknown = exception;
    let depth = 0;

    while (current instanceof Error && current.cause) {
      depth++;
      const cause = current.cause as unknown;

      if (cause instanceof Error) {
        this.logger.error(
          `[cause depth=${depth}] ${cause.constructor.name}: ${cause.message}`,
          cause.stack,
        );
      } else {
        this.logger.error(`[cause depth=${depth}]`, String(cause));
      }

      current = cause;
    }
  }
}
