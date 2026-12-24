import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { AllExceptionsFilter } from './AllExceptions.filter';

function makeHost() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });

  const host = new ExecutionContextHost([{ url: '/accounts' }, { status }]);

  return { host, status, json };
}

function makePostgresError(code: string): Error {
  return Object.assign(new Error('postgres failure'), { code });
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    filter = new AllExceptionsFilter();
  });

  afterEach(() => jest.restoreAllMocks());

  it('should map 55P03 to 503', () => {
    const { host, status, json } = makeHost();

    filter.catch(makePostgresError('55P03'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith({
      statusCode: 503,
      message: 'Service temporarily unavailable',
      path: '/accounts',
    });
  });

  it('should map 40P01 to 503', () => {
    const { host, status, json } = makeHost();

    filter.catch(makePostgresError('40P01'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith({
      statusCode: 503,
      message: 'Service temporarily unavailable',
      path: '/accounts',
    });
  });

  it('should map 57014 nested in the cause chain to 503', () => {
    const { host, status, json } = makeHost();
    const error = new Error('wrapped', {
      cause: makePostgresError('57014'),
    });

    filter.catch(error, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith({
      statusCode: 503,
      message: 'Service temporarily unavailable',
      path: '/accounts',
    });
  });

  it.each([
    [{ status: 413 }, 413],
    [{ statusCode: 413 }, 413],
    [{ type: 'entity.too.large' }, 413],
    [{ type: 'entity.parse.failed' }, 400],
    [{ type: 'encoding.unsupported' }, 415],
    [{ type: 'stream.not.readable', status: 500 }, 500],
  ] as const)(
    'maps parser error %j to %i without exposing the request',
    (fields, expected) => {
      const { host, status, json } = makeHost();
      filter.catch(
        Object.assign(new Error('private content'), fields, {
          body: 'private content',
        }),
        host,
      );
      expect(status).toHaveBeenCalledWith(expected);
      expect(json).toHaveBeenCalledWith({
        statusCode: expected,
        message: expect.not.stringContaining('private content'),
        path: '/accounts',
      });
    },
  );

  it('returns a safe verification message for a rejected request body', () => {
    const { host, status, json } = makeHost();
    const error = Object.assign(new Error('private content'), {
      type: 'entity.verify.failed',
      body: 'private content',
      cause: new Error('private content'),
    });
    filter.catch(error, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(json).toHaveBeenCalledWith({
      statusCode: 403,
      message: 'Falha na verificação da requisição.',
      path: '/accounts',
    });
    expect(Logger.prototype.error).not.toHaveBeenCalled();
  });

  it('should map a plain Error to 500', () => {
    const { host, status, json } = makeHost();

    filter.catch(new Error('bug'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({
      statusCode: 500,
      message: 'Internal server error',
      path: '/accounts',
    });
  });

  it('should keep HttpException status untouched', () => {
    const { host, status, json } = makeHost();
    const exception = new HttpException('Account not found', 404);

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(exception.getResponse());
  });
});
