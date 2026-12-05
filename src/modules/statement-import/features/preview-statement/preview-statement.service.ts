import { AccountType } from '@constants/enums';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { UnsupportedStatementAccountError } from '@modules/statement-import/errors/unsupported-statement-account.error';
import { parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import { groupStatementMatches } from '@modules/statement-import/preview/group-statement-matches';
import { statementPreviewFingerprint } from '@modules/statement-import/preview/statement-preview-fingerprint';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { expandedStatementDateRange } from '@modules/statement-import/preview/statement-date-range';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
import { GetWorkspaceTimezoneService } from '@modules/workspace/services/get-workspace-timezone.service';
import { Injectable } from '@nestjs/common';
import { BusinessRuleDomainError } from '@shared/core/errors/DomainError';
import { Either, left, right } from '@shared/core/errors/Either';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { StatementRevisionRepository } from '@modules/statement-import/repositories/statement-revision.repository';
import { createHash } from 'node:crypto';
import {
  merchantLookupKey,
  merchantLookupKeys,
} from '@modules/statement-import/recognition/merchant-lookup';
import { StatementMerchantRepository } from '@modules/statement-import/repositories/statement-merchant.repository';

type PreviewRequest = {
  actorId: string;
  workspaceId: string;
  accountId: string;
  file: Uint8Array;
};
type ParsedStatement = ReturnType<typeof parseOfxStatement>;
export type PreviewResponse = Omit<ParsedStatement, 'rows'> & {
  rows: Array<
    ReturnType<typeof groupStatementMatches>[number] & {
      suggestedCategoryId?: string;
      merchantGroup?: string;
    }
  >;
  accountIdentityVerified: false;
  reviewFingerprint: string;
  reviewToken: string;
};

@Injectable()
export class PreviewStatementService {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly candidates: StatementCandidateRepository,
    private readonly timezone: GetWorkspaceTimezoneService,
    private readonly tokens: StatementPreviewTokenService,
    private readonly revisions: StatementRevisionRepository,
    private readonly merchants: StatementMerchantRepository,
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
      const range = expandedStatementDateRange(statement.rows);
      const timezone = await this.timezone.execute(workspaceId);
      const matches = range
        ? await this.candidates.findCandidates({
            workspaceId,
            accountId,
            timezone,
            ...range,
          })
        : [];
      const rows = groupStatementMatches(statement.rows, matches);
      const suggestions = await this.merchants.findLatest({
        workspaceId,
        keys: merchantLookupKeys(rows),
      });
      const reviewFingerprint = statementPreviewFingerprint({
        workspaceId,
        accountId,
        balanceCents: account.balance,
        timezone,
        file,
        candidates: matches,
        suggestions,
        historyVersion: await this.revisions.countModified(
          accountId,
          createHash('sha256').update(file).digest('hex'),
        ),
      });
      const categories = new Map(
        suggestions.map(({ merchantKey, type, categoryId }) => [
          JSON.stringify([merchantKey, type]),
          categoryId,
        ]),
      );
      return right({
        ...statement,
        rows: rows.map((row) => {
          const key = merchantLookupKey(row);
          if (!key) return row;
          const identifier = JSON.stringify([key.merchantKey, key.type]);
          const merchantGroup = createHash('sha256')
            .update(identifier)
            .digest('hex');
          const categoryId = categories.get(identifier);
          return categoryId
            ? { ...row, merchantGroup, suggestedCategoryId: categoryId }
            : { ...row, merchantGroup };
        }),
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
