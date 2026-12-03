import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';
import { StatementPreviewTokenService } from './statement-preview-token.service';
import { tokenPayloadSchema } from '@providers/auth/strategys/jwtStrategy';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const jwt = new JwtService({
  privateKey,
  publicKey,
  signOptions: { algorithm: 'RS256' },
});
const service = new StatementPreviewTokenService(jwt);
const reviewed = {
  actorId: 'user-1',
  workspaceId: 'workspace-1',
  accountId: 'account-1',
  fingerprint: 'a'.repeat(64),
};

describe('statement preview token', () => {
  afterEach(() => jest.useRealTimers());

  it('binds the review to the actor, workspace and account', () => {
    const token = service.issue(reviewed);
    expect(service.verify(token, reviewed)).toBe(reviewed.fingerprint);
    expect(() =>
      service.verify(token, { ...reviewed, actorId: 'other' }),
    ).toThrow();
    expect(() =>
      service.verify(token, { ...reviewed, workspaceId: 'other' }),
    ).toThrow();
    expect(() =>
      service.verify(token, { ...reviewed, accountId: 'other' }),
    ).toThrow();
  });

  it('expires after fifteen minutes', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-03T12:00:00Z'));
    const token = service.issue(reviewed);
    jest.setSystemTime(new Date('2026-12-03T12:15:00Z'));
    expect(() => service.verify(token, reviewed)).toThrow();
  });

  it('rejects modified and unrelated tokens', () => {
    const token = service.issue(reviewed);
    expect(() => service.verify(`${token}x`, reviewed)).toThrow();
    const unrelated = jwt.sign({
      sub: reviewed.actorId,
      workspaceId: reviewed.workspaceId,
      role: 'USER',
    });
    expect(() => service.verify(unrelated, reviewed)).toThrow();
  });

  it('rejects a signed token without an expiration', () => {
    const token = jwt.sign(
      {
        sub: reviewed.actorId,
        workspaceId: reviewed.workspaceId,
        accountId: reviewed.accountId,
        fingerprint: reviewed.fingerprint,
        purpose: 'statement-import-preview',
      },
      {
        algorithm: 'RS256',
        audience: 'statement-import-preview',
        issuer: 'nomina',
      },
    );
    expect(() => service.verify(token, reviewed)).toThrow();
  });

  it('cannot be used as an access token', () => {
    const token = service.issue({
      ...reviewed,
      actorId: 'a24e8d6f-374e-4d44-925f-9716f36a4f28',
      workspaceId: 'cb347137-05dc-4701-bd10-a8e1d29de51a',
    });
    expect(tokenPayloadSchema.safeParse(jwt.decode(token)).success).toBe(false);
  });
});
