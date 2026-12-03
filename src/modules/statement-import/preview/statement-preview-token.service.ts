import { StatementBatchStateError } from '@modules/statement-import/errors/statement-commit.error';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';

const AUDIENCE = 'statement-import-preview';
const ISSUER = 'nomina';
const MAX_AGE = '15m';
const claimsSchema = z.object({
  sub: z.string().min(1),
  workspaceId: z.string().min(1),
  accountId: z.string().min(1),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  purpose: z.literal('statement-import-preview'),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().nonnegative(),
});
type Scope = { actorId: string; workspaceId: string; accountId: string };
type Reviewed = Scope & { fingerprint: string };

@Injectable()
export class StatementPreviewTokenService {
  constructor(private readonly jwt: JwtService) {}

  issue(reviewed: Reviewed): string {
    return this.jwt.sign(
      {
        workspaceId: reviewed.workspaceId,
        accountId: reviewed.accountId,
        fingerprint: reviewed.fingerprint,
        purpose: AUDIENCE,
      },
      {
        algorithm: 'RS256',
        subject: reviewed.actorId,
        audience: AUDIENCE,
        issuer: ISSUER,
        expiresIn: MAX_AGE,
      },
    );
  }

  verify(token: string, scope: Scope): string {
    try {
      const claims: unknown = this.jwt.verify(token, {
        algorithms: ['RS256'],
        audience: AUDIENCE,
        issuer: ISSUER,
        maxAge: MAX_AGE,
      });
      const parsed = claimsSchema.parse(claims);
      if (parsed.exp <= parsed.iat || parsed.exp - parsed.iat > 15 * 60)
        throw new StatementBatchStateError();
      if (
        parsed.sub !== scope.actorId ||
        parsed.workspaceId !== scope.workspaceId ||
        parsed.accountId !== scope.accountId
      )
        throw new StatementBatchStateError();
      return parsed.fingerprint;
    } catch {
      throw new StatementBatchStateError();
    }
  }
}
