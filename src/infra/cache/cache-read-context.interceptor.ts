import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { CacheReadContext } from './cache-read-context';

@Injectable()
export class CacheReadContextInterceptor implements NestInterceptor {
  constructor(private readonly context: CacheReadContext) {}

  intercept(
    _execution: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return new Observable((subscriber) =>
      this.context.run(() => next.handle().subscribe(subscriber)),
    );
  }
}
