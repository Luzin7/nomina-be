import { AccountType } from '@constants/enums';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { InvalidStatementFileError } from '@modules/statement-import/errors/invalid-statement-file.error';
import { InvalidStatementValueError } from '@modules/statement-import/errors/invalid-statement-value.error';
import { UnsupportedStatementAccountError } from '@modules/statement-import/errors/unsupported-statement-account.error';
import { parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import { Injectable } from '@nestjs/common';
import { Either, left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';

type PreviewRequest = {
  workspaceId: string;
  accountId: string;
  file: Uint8Array;
};
type PreviewResponse = ReturnType<typeof parseOfxStatement> & {
  accountIdentityVerified: false;
};

@Injectable()
export class PreviewStatementService {
  constructor(private readonly accounts: AccountRepository) {}

  async execute({
    workspaceId,
    accountId,
    file,
  }: PreviewRequest): Promise<Either<Error, PreviewResponse>> {
    const account = await this.accounts.findById(accountId);
    if (account?.workspaceId !== workspaceId)
      return left(new UnauthorizedError());
    if (account.type !== AccountType.CHECKING)
      return left(new UnsupportedStatementAccountError());

    try {
      return right({
        ...parseOfxStatement(file),
        accountIdentityVerified: false,
      });
    } catch (error) {
      if (
        error instanceof InvalidStatementFileError ||
        error instanceof InvalidStatementValueError
      )
        return left(error);
      throw error;
    }
  }
}
