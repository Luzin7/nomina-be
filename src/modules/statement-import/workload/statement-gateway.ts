import type { NextFunction, Request, Response } from 'express';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Logger } from '@nestjs/common';
import { reportThrottled } from '@shared/cache/report-throttle';

const TIMEOUT_MS = 30_000;
const ROUTE = /^\/api\/v1\/statement-import\/[A-Za-z0-9-]+\/(preview|commit)$/;
const logger = new Logger('StatementGateway');

class InvalidStatementGatewayConfigurationError extends Error {}
class StatementGatewayUnavailableError extends Error {
  constructor() {
    super('Statement processor is unavailable');
    this.name = 'StatementGatewayUnavailableError';
  }
}

export function statementGateway(target?: string, timeoutMs = TIMEOUT_MS) {
  const url = target ? new URL(target) : null;
  if (
    url &&
    (!['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash)
  )
    throw new InvalidStatementGatewayConfigurationError();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'POST' || !ROUTE.test(req.path)) {
      next();
      return;
    }
    if (!url || req.headers['x-nomina-statement-gateway']) {
      res.status(503).json({ message: 'Importação de extratos indisponível.' });
      return;
    }
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const upstream = send(
      new URL(req.path, url),
      {
        method: 'POST',
        headers: {
          'x-nomina-statement-gateway': '1',
          ...(req.headers.authorization
            ? { authorization: req.headers.authorization }
            : {}),
          ...(req.headers['content-type']
            ? { 'content-type': req.headers['content-type'] }
            : {}),
          ...(req.headers['content-length']
            ? { 'content-length': req.headers['content-length'] }
            : {}),
        },
        timeout: timeoutMs,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        res.status(response.statusCode ?? 502);
        for (const name of ['content-type', 'cache-control', 'retry-after']) {
          const value = response.headers[name];
          if (value) res.setHeader(name, value);
        }
        response.on('error', () => res.destroy());
        response.pipe(res);
      },
    );
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => {
      if (req.aborted || res.destroyed) return;
      logger.error('statement processor unavailable');
      reportThrottled(
        'statement-import:gateway',
        new StatementGatewayUnavailableError(),
        { extra: { reason: 'transport' } },
      );
      if (res.headersSent) return res.destroy();
      res.status(503).json({
        message: 'Não foi possível processar o extrato. Tente novamente.',
      });
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  };
}
