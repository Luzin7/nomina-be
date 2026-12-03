import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import {
  makeCheckingAccount,
  makeCreditCard,
} from '@modules/account/test-helpers/mock-factories';
import { PreviewStatementService } from './preview-statement.service';

const file = Buffer.from(
  'OFXHEADER:100\n<OFX><BANKACCTFROM><BANKID>077\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261130\n<TRNAMT>-84.90\n<FITID>id-1\n<MEMO>Mercado\n</STMTTRN></BANKTRANLIST></OFX>',
);

describe('preview statement', () => {
  const accounts = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<AccountRepository>;
  const service = new PreviewStatementService(accounts);
  const request = { workspaceId: 'ws-1', accountId: 'acc-2', file };

  beforeEach(() => jest.resetAllMocks());

  it('returns parsed rows without changing the account balance', async () => {
    const account = makeCheckingAccount();
    accounts.findById.mockResolvedValue(account);
    const result = await service.execute(request);
    expect(result.isRight()).toBe(true);
    expect(result.value).toEqual({
      bank: 'inter',
      accountIdentityVerified: false,
      rows: [
        {
          date: '2026-11-30',
          amountCents: -8490,
          nativeId: 'id-1',
          description: 'Mercado',
        },
      ],
    });
    expect(account.balance).toBe(100000n);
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
