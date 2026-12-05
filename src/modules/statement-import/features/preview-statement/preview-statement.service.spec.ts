import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import {
  makeCheckingAccount,
  makeCreditCard,
} from '@modules/account/test-helpers/mock-factories';
import { PreviewStatementService } from './preview-statement.service';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { StatementMerchantRepository } from '@modules/statement-import/repositories/statement-merchant.repository';
import { TransactionType } from '@constants/enums';

const file = Buffer.from(
  'OFXHEADER:100\n<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-84.90\n<FITID>id-1\n<MEMO>Mercado\n</STMTTRN></BANKTRANLIST></OFX>',
);

describe('preview statement', () => {
  const accounts = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<AccountRepository>;
  const candidates = {
    findCandidates: jest.fn(),
  } as unknown as jest.Mocked<StatementCandidateRepository>;
  const timezone = {
    execute: jest.fn(),
  } as unknown as jest.Mocked<GetWorkspaceTimezoneService>;
  const tokens = {
    issue: jest.fn().mockReturnValue('signed-preview'),
  } as unknown as jest.Mocked<StatementPreviewTokenService>;
  const merchants = {
    findLatest: jest.fn(),
  } as unknown as jest.Mocked<StatementMerchantRepository>;
  const service = new PreviewStatementService(
    accounts,
    candidates,
    timezone,
    tokens,
    {
      countModified: jest.fn().mockResolvedValue(0),
    } as unknown as StatementRevisionRepository,
    merchants,
  );
  const request = {
    actorId: 'user-1',
    workspaceId: 'ws-1',
    accountId: 'acc-2',
    file,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    candidates.findCandidates.mockResolvedValue([]);
    timezone.execute.mockResolvedValue('America/Sao_Paulo');
    tokens.issue.mockReturnValue('signed-preview');
    merchants.findLatest.mockResolvedValue([]);
  });

  it('offers an editable category suggestion for a new merchant match', async () => {
    accounts.findById.mockResolvedValue(makeCheckingAccount());
    merchants.findLatest.mockResolvedValue([
      {
        merchantKey: 'MERCADO',
        type: TransactionType.EXPENSE,
        categoryId: 'food',
      },
    ]);
    const result = await service.execute(request);
    if (result.isLeft()) throw result.value;
    expect(merchants.findLatest).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      keys: [{ merchantKey: 'MERCADO', type: 'EXPENSE' }],
    });
    expect(result.value.rows[0]).toMatchObject({ suggestedCategoryId: 'food' });
    expect(result.value.rows[0].merchantGroup).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns parsed rows without changing the account balance', async () => {
    const account = makeCheckingAccount();
    accounts.findById.mockResolvedValue(account);
    const result = await service.execute(request);
    expect(result.isRight()).toBe(true);
    expect(result.value).toEqual({
      bank: 'inter',
      accountIdentityVerified: false,
      reviewFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      reviewToken: 'signed-preview',
      rows: [
        {
          date: '2026-11-30',
          amountCents: -8490,
          nativeId: 'id-1',
          description: 'Mercado',
          merchantGroup: expect.stringMatching(/^[a-f0-9]{64}$/),
          alerts: [],
          match: {
            classification: 'new',
            candidateCount: 0,
            candidates: [],
            suspectedKinds: [],
          },
        },
      ],
    });
    expect(account.balance).toBe(100000n);
    expect(tokens.issue).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'user-1',
        workspaceId: 'ws-1',
        accountId: 'acc-2',
        fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
  });

  it('changes the review fingerprint when the account balance changes', async () => {
    accounts.findById.mockResolvedValue(makeCheckingAccount());
    const first = await service.execute(request);
    accounts.findById.mockResolvedValue(
      makeCheckingAccount({ balance: 99999n }),
    );
    const second = await service.execute(request);
    if (first.isLeft()) throw first.value;
    if (second.isLeft()) throw second.value;
    expect(first.value.reviewFingerprint).not.toBe(
      second.value.reviewFingerprint,
    );
  });

  it('shows a matching ledger entry as ambiguous without automatically discarding it', async () => {
    accounts.findById.mockResolvedValue(makeCheckingAccount());
    candidates.findCandidates.mockResolvedValue([
      {
        id: 'tx-1',
        date: '2026-11-30',
        amountCents: -8490,
        title: 'Mercado manual',
        status: 'COMPLETED',
        kind: 'ordinary',
        updatedAt: null,
      },
    ]);
    const result = await service.execute(request);
    expect(result.isRight()).toBe(true);
    if (result.isLeft()) throw result.value;
    expect(result.value.rows[0].match).toEqual({
      classification: 'ambiguous',
      candidateCount: 1,
      suspectedKinds: ['ordinary'],
      candidates: [
        {
          id: 'tx-1',
          title: 'Mercado manual',
          status: 'COMPLETED',
          kind: 'ordinary',
          date: '2026-11-30',
        },
      ],
    });
    expect(candidates.findCandidates).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      accountId: 'acc-2',
      timezone: 'America/Sao_Paulo',
      startDate: '2026-11-29',
      endDate: '2026-12-01',
    });
  });

  it('rejects another workspace before parsing the file', async () => {
    accounts.findById.mockResolvedValue(
      makeCheckingAccount({ workspaceId: 'different' }),
    );
    const result = await service.execute({
      ...request,
      file: Buffer.from('invalid'),
    });
    expect(result.isLeft()).toBe(true);
    expect(result.value.constructor.name).toBe('UnauthorizedError');
  });

  it('rejects credit card accounts', async () => {
    accounts.findById.mockResolvedValue(makeCreditCard());
    const result = await service.execute(request);
    expect(result.isLeft()).toBe(true);
    expect(result.value.constructor.name).toBe(
      'UnsupportedStatementAccountError',
    );
  });

  it('returns a safe domain error for invalid files', async () => {
    accounts.findById.mockResolvedValue(makeCheckingAccount());
    const result = await service.execute({
      ...request,
      file: Buffer.from('invalid'),
    });
    expect(result.isLeft()).toBe(true);
    expect(result.value.constructor.name).toBe('InvalidStatementFileError');
  });
});
