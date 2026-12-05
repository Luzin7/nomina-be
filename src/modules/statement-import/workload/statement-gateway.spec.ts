import express from 'express';
import { createServer, request as httpRequest, Server } from 'node:http';
import request from 'supertest';
import { statementGateway } from './statement-gateway';
import { reportThrottled } from '@shared/cache/report-throttle';

jest.mock('@shared/cache/report-throttle', () => ({
  reportThrottled: jest.fn(),
}));

describe('statement gateway', () => {
  let upstream: Server;
  let target: string;

  beforeEach(async () => {
    upstream = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            path: req.url,
            auth: req.headers.authorization,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      });
    });
    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve),
    );
    const address = upstream.address();
    if (!address || typeof address === 'string')
      throw new Error('missing address');
    target = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('streams a statement request and bearer token to the configured processor', async () => {
    const app = express();
    app.use(statementGateway(target));
    const result = await request(app)
      .post('/api/v1/statement-import/abc/preview')
      .set('Authorization', 'Bearer sample')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('OFX'));
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      path: '/api/v1/statement-import/abc/preview',
      auth: 'Bearer sample',
      body: 'OFX',
    });
  });

  it('leaves unrelated requests in the API', async () => {
    const app = express();
    app.use(statementGateway(target));
    app.get('/api/v1/account', (_req, res) => res.status(204).end());
    expect((await request(app).get('/api/v1/account')).status).toBe(204);
  });

  it('does not forward arbitrary routes or unsupported methods', async () => {
    const app = express();
    app.use(statementGateway(target));
    expect(
      (await request(app).post('/api/v1/statement-import/abc/other')).status,
    ).toBe(404);
    expect(
      (await request(app).get('/api/v1/statement-import/abc/commit')).status,
    ).toBe(404);
  });

  it('never uses an absolute request URL as the forwarding destination', async () => {
    const app = express();
    app.use(statementGateway(target));
    const gateway = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => gateway.once('listening', resolve));
    const address = gateway.address();
    if (!address || typeof address === 'string')
      throw new Error('missing address');
    const result = await new Promise<{ path: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: address.port,
          method: 'POST',
          path: 'http://attacker.invalid/api/v1/statement-import/abc/preview',
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () =>
            resolve(JSON.parse(Buffer.concat(chunks).toString())),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(result.path).toBe('/api/v1/statement-import/abc/preview');
    await new Promise<void>((resolve, reject) =>
      gateway.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('fails closed if the processor is unavailable', async () => {
    const app = express();
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve())),
    );
    upstream = createServer();
    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve),
    );
    const address = upstream.address();
    if (!address || typeof address === 'string')
      throw new Error('missing address');
    const closedTarget = `http://127.0.0.1:${address.port}`;
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve())),
    );
    upstream = createServer();
    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve),
    );
    app.use(statementGateway(closedTarget));
    app.post('/api/v1/statement-import/abc/commit', (_req, res) =>
      res.status(200).end(),
    );
    expect(
      (await request(app).post('/api/v1/statement-import/abc/commit')).status,
    ).toBe(503);
    expect(reportThrottled).toHaveBeenCalledWith(
      'statement-import:gateway',
      expect.any(Error),
      expect.any(Object),
    );
  });

  it('rejects unsafe processor URLs', () => {
    expect(() =>
      statementGateway('http://user:password@example.com'),
    ).toThrow();
    expect(() => statementGateway('file:///etc/passwd')).toThrow();
    expect(() => statementGateway('http://example.com/path')).toThrow();
  });

  it('keeps import disabled when no processor is configured', async () => {
    const app = express();
    app.use(statementGateway());
    app.post('/api/v1/statement-import/abc/commit', (_req, res) =>
      res.status(200).end(),
    );
    expect(
      (await request(app).post('/api/v1/statement-import/abc/commit')).status,
    ).toBe(503);
  });

  it('rejects a request that has already been forwarded', async () => {
    const app = express();
    app.use(statementGateway(target));
    const result = await request(app)
      .post('/api/v1/statement-import/abc/commit')
      .set('x-nomina-statement-gateway', '1');
    expect(result.status).toBe(503);
  });

  it('limits the total time spent waiting for the processor', async () => {
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve())),
    );
    upstream = createServer((_req, res) => {
      const timer = setInterval(() => res.write(' '), 10);
      res.on('close', () => clearInterval(timer));
    });
    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve),
    );
    const address = upstream.address();
    if (!address || typeof address === 'string')
      throw new Error('missing address');
    const app = express();
    app.use(statementGateway(`http://127.0.0.1:${address.port}`, 50));
    const started = Date.now();
    await expect(
      request(app)
        .post('/api/v1/statement-import/abc/preview')
        .timeout({ deadline: 500 }),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(400);
  });
});
