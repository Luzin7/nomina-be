import { AccountType } from '@constants/enums';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { UnsupportedStatementAccountError } from '@modules/statement-import/errors/unsupported-statement-account.error';
import { parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import { groupStatementMatches } from '@modules/statement-import/preview/group-statement-matches';
import { statementPreviewFingerprint } from '@modules/statement-import/preview/statement-preview-fingerprint';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Injectable } from '@nestjs/common';
import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';

type PreviewRequest = {
  actorId: string;
  workspaceId: string;
  accountId: string;
  file: Uint8Array;
};
type ParsedStatement = ReturnType<typeof parseOfxStatement>;
type PreviewResponse = Omit<ParsedStatement, 'rows'> & {
  rows: ReturnType<typeof groupStatementMatches>;
  accountIdentityVerified: false;
  reviewFingerprint: string;
  reviewToken: string;
};

function dateRange(
  rows: ParsedStatement['rows'],
): { startDate: string; endDate: string } | null {
  if (rows.length === 0) return null;
  let startDate = rows[0].date;
  let endDate = rows[0].date;
  for (const row of rows) {
    if (row.date < startDate) startDate = row.date;
    if (row.date > endDate) endDate = row.date;
  }
  return { startDate, endDate };
}

@Injectable()
export class PreviewStatementService {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly candidates: StatementCandidateRepository,
    private readonly timezone: GetWorkspaceTimezoneService,
    private readonly tokens: StatementPreviewTokenService,
  ) {}

  async execute({
    actorId,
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
      const statement = parseOfxStatement(file);
      const range = dateRange(statement.rows);
      const timezone = await this.timezone.execute(workspaceId);
      const matches = range
        ? await this.candidates.findCandidates({
            workspaceId,
            accountId,
            timezone,
            ...range,
          })
        : [];
      const reviewFingerprint = statementPreviewFingerprint({
        workspaceId,
        accountId,
        balanceCents: account.balance,
        timezone,
        file,
        candidates: matches,
      });
      return right({
        ...statement,
        rows: groupStatementMatches(statement.rows, matches),
        accountIdentityVerified: false,
        reviewFingerprint,
        reviewToken: this.tokens.issue({
          actorId,
          workspaceId,
          accountId,
          fingerprint: reviewFingerprint,
        }),
      });
    } catch (error) {
      if (error instanceof BusinessRuleDomainError) return left(error);
      throw error;
    }
  }
}
