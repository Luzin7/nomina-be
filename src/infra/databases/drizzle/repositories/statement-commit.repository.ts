import {
  AccountType,
  BalanceMovementCause,
  TransactionStatus,
  TransactionType,
  UserRole,
} from '@constants/enums';
import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import * as schema from '@infra/databases/drizzle/schema';
import { StatementCandidateRepository } from '@modules/statement-import/repositories/statement-candidate.repository';
import {
  StatementCommitRepository,
  type StatementCommitRequest,
  type StatementCommitResult,
  type StatementDecision,
} from '@modules/statement-import/repositories/statement-commit.repository';
import {
  SYSTEM_CATEGORY,
  SYSTEM_CATEGORY_LIST,
} from '@modules/category/constants/system-categories';
import {
  applyBalanceMovement,
  type DrizzleTransaction,
} from '@infra/databases/drizzle/repositories/balance-movement';
import {
  StatementPreviewChangedError,
  StatementRowDecisionError,
  StatementFutureDateError,
  StatementPaymentReviewError,
  StatementDuplicateRowError,
  StatementBalanceChangedError,
} from '@modules/statement-import/errors/statement-commit.error';
import { parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import { statementPreviewFingerprint } from '@modules/statement-import/preview/statement-preview-fingerprint';
import { StatementPreviewTokenService } from '@modules/statement-import/preview/statement-preview-token.service';
import { expandedStatementDateRange } from '@modules/statement-import/preview/statement-date-range';
import { groupStatementMatches } from '@modules/statement-import/preview/group-statement-matches';
import { UNCLASSIFIED_CATEGORIES } from '@modules/statement-import/commit/unclassified-categories';
import { DateProvider } from '@providers/date/contracts/DateProvider';
import { Injectable } from '@nestjs/common';
import { UnauthorizedError } from '@shared/errors/UnauthorizedError';
import { and, count, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import {
  merchantLookupKey,
  merchantLookupKeys,
} from '@modules/statement-import/recognition/merchant-lookup';
import { StatementMerchantRepository } from '@modules/statement-import/repositories/statement-merchant.repository';
import { insertImportedStatementRows } from '@infra/databases/drizzle/repositories/statement-bulk-insert';

type ParsedRow = ReturnType<typeof parseOfxStatement>['rows'][number];
type SelectedRow = {
  row: ParsedRow;
  rowNumber: number;
  categoryId: string;
  categorySource: 'user_selected' | 'merchant_history' | 'pending';
  sourceKey: string;
  confirmedDistinct: boolean;
};
type LinkedRow = {
  row: ParsedRow;
  rowNumber: number;
  transactionId: string;
};
type TransferRow = {
  row: ParsedRow;
  rowNumber: number;
  sourceKey: string;
  confirmedDistinct: boolean;
  investmentAccountId: string;
  investmentBalanceMode: 'apply' | 'preserve_current';
  expectedInvestmentBalanceCents: number;
};
type LockedAccount = {
  balance: number;
  timezone: string;
  investments: Map<string, number>;
};

function assertReviewedDecision(
  row: ReturnType<typeof groupStatementMatches>[number],
  decision: StatementDecision | undefined,
): void {
  if (decision?.decision === 'link') {
    if (
      !row.match.candidates.some(
        (candidate) =>
          candidate.id === decision.transactionId &&
          candidate.status === TransactionStatus.COMPLETED,
      )
    )
      throw new StatementRowDecisionError();
    return;
  }
  if (decision?.decision === 'transfer') {
    if (row.alerts.includes('possible_card_payment'))
      throw new StatementRowDecisionError();
    if (
      (row.match.classification === 'ambiguous') !==
      (decision.confirmedDistinct === true)
    )
      throw new StatementRowDecisionError();
    return;
  }
  if (decision?.decision !== 'import') return;
  if (decision.confirmedDistinct && row.match.classification !== 'ambiguous')
    throw new StatementRowDecisionError();
  const hasPayment =
    row.alerts.length > 0 ||
    row.match.suspectedKinds.includes('card_payment') ||
    row.match.suspectedKinds.includes('own_transfer');
  if (hasPayment && decision.confirmedOrdinary !== true)
    throw new StatementPaymentReviewError();
}

function selectRows(
  rows: ParsedRow[],
  decisions: StatementDecision[],
): { selected: SelectedRow[]; linked: LinkedRow[]; transfers: TransferRow[] } {
  if (decisions.length !== rows.length) throw new StatementRowDecisionError();
  const byId = new Map(
    decisions.map((decision) => [decision.nativeId, decision]),
  );
  if (byId.size !== rows.length) throw new StatementRowDecisionError();
  const selected: SelectedRow[] = [];
  const linked: LinkedRow[] = [];
  const transfers: TransferRow[] = [];
  const linkedIds = new Set<string>();
  const occurrences = new Map<string, number>();
  rows.forEach((row, index) => {
    const group = `${row.date}|${row.amountCents}`;
    const occurrence = (occurrences.get(group) ?? 0) + 1;
    occurrences.set(group, occurrence);
    const decision = byId.get(row.nativeId);
    if (
      !decision ||
      !['import', 'skip', 'link', 'transfer'].includes(decision.decision)
    )
      throw new StatementRowDecisionError();
    if (decision.decision === 'skip') return;
    if (decision.decision === 'link') {
      if (
        !decision.transactionId ||
        linkedIds.has(decision.transactionId) ||
        row.amountCents === 0
      )
        throw new StatementRowDecisionError();
      linkedIds.add(decision.transactionId);
      linked.push({
        row,
        rowNumber: index + 1,
        transactionId: decision.transactionId,
      });
      return;
    }
    const sourceKey = createHash('sha256')
      .update(
        decision.confirmedDistinct
          ? `v1-distinct|${group}|${row.nativeId}`
          : `v1|${group}|${occurrence}`,
      )
      .digest('hex');
    if (decision.decision === 'transfer') {
      if (
        !decision.investmentAccountId ||
        !['apply', 'preserve_current'].includes(
          decision.investmentBalanceMode ?? '',
        ) ||
        !Number.isSafeInteger(decision.expectedInvestmentBalanceCents) ||
        row.amountCents === 0
      )
        throw new StatementRowDecisionError();
      transfers.push({
        row,
        rowNumber: index + 1,
        sourceKey,
        confirmedDistinct: decision.confirmedDistinct === true,
        investmentAccountId: decision.investmentAccountId,
        investmentBalanceMode: decision.investmentBalanceMode as
          | 'apply'
          | 'preserve_current',
        expectedInvestmentBalanceCents:
          decision.expectedInvestmentBalanceCents as number,
      });
      return;
    }
    if (
      decision.categoryId === '' ||
      row.amountCents === 0 ||
      (decision.categorySource && !decision.categoryId)
    )
      throw new StatementRowDecisionError();
    const unclassified =
      row.amountCents < 0
        ? UNCLASSIFIED_CATEGORIES.expense
        : UNCLASSIFIED_CATEGORIES.income;
    selected.push({
      row,
      rowNumber: index + 1,
      categoryId: decision.categoryId ?? unclassified.id,
      categorySource: decision.categoryId
        ? (decision.categorySource ?? 'user_selected')
        : 'pending',
      sourceKey,
      confirmedDistinct: decision.confirmedDistinct === true,
    });
  });
  if (!selected.length && !linked.length && !transfers.length)
    throw new StatementRowDecisionError();
  return { selected, linked, transfers };
}

@Injectable()
export class DrizzleStatementCommitRepository extends StatementCommitRepository {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly date: DateProvider,
    private readonly candidates: StatementCandidateRepository,
    private readonly tokens: StatementPreviewTokenService,
    private readonly merchants: StatementMerchantRepository,
  ) {
    super();
  }

  async execute(
    request: StatementCommitRequest,
  ): Promise<StatementCommitResult> {
    if (
      request.balanceMode !== 'apply' &&
      request.balanceMode !== 'preserve_current'
    )
      throw new StatementRowDecisionError();
    const statement = parseOfxStatement(request.file);
    const { selected, linked, transfers } = selectRows(
      statement.rows,
      request.decisions,
    );
    const fileHash = createHash('sha256').update(request.file).digest('hex');
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '3s'`);
      await tx.execute(sql`set local statement_timeout = '15s'`);
      await this.assertMembership(tx, request);
      const account = await this.lockAccount(tx, request, transfers);
      const existing = await tx
        .select({ id: schema.statementImportBatches.id })
        .from(schema.statementImportBatches)
        .where(
          and(
            eq(schema.statementImportBatches.accountId, request.accountId),
            eq(schema.statementImportBatches.fileHash, fileHash),
            eq(schema.statementImportBatches.status, 'committed'),
          ),
        )
        .limit(1);
      if (existing[0]) {
        // Only links are persisted as skipped rows; unselected rows are not stored.
        const [counts] = await tx
          .select({
            importedCount: sql<number>`(count(*) filter (where ${schema.statementImportRows.status} = 'committed'))::int`,
            linkedCount: sql<number>`(count(*) filter (where ${schema.statementImportRows.status} = 'skipped'))::int`,
          })
          .from(schema.statementImportRows)
          .where(eq(schema.statementImportRows.batchId, existing[0].id));
        return {
          batchId: existing[0].id,
          replayed: true,
          importedCount: counts.importedCount,
          linkedCount: counts.linkedCount,
        };
      }
      this.validateInvestmentBalances(account, transfers);
      await this.verifyPreview(tx, request, account, statement.rows, linked);
      await this.assertNoOverlappingAmounts(tx, request.accountId, [
        ...selected,
        ...transfers,
      ]);
      await this.ensureUnclassifiedCategories(tx, selected);
      await this.validateCategories(tx, request.workspaceId, selected);
      return this.persist(
        tx,
        request,
        account,
        statement.bank,
        fileHash,
        selected,
        linked,
        transfers,
      );
    });
  }

  private async assertNoOverlappingAmounts(
    tx: DrizzleTransaction,
    accountId: string,
    rows: Array<Pick<SelectedRow, 'row' | 'sourceKey' | 'confirmedDistinct'>>,
  ): Promise<void> {
    if (!rows.length) return;
    const groups = new Map<string, [string, number, string, boolean]>();
    for (const entry of rows) {
      const { row, sourceKey } = entry;
      const confirmed = entry.confirmedDistinct;
      groups.set(
        `${row.date}|${row.amountCents}|${confirmed ? sourceKey : 'unconfirmed'}`,
        [row.date, row.amountCents, sourceKey, confirmed],
      );
    }
    const existing = await tx.execute(sql`
      SELECT 1 FROM ${schema.statementImportRows} AS saved
      INNER JOIN jsonb_array_elements(${JSON.stringify([...groups.values()])}::jsonb) AS incoming(value)
        ON saved.date = (incoming.value->>0)::date
        AND saved.amount_cents = (incoming.value->>1)::bigint
        AND ((incoming.value->>3)::boolean = false OR saved.source_key = incoming.value->>2)
      WHERE saved.account_id = ${accountId}
        AND saved.status IN ('committed', 'skipped')
      LIMIT 1
    `);
    if (existing.length) throw new StatementDuplicateRowError();
  }

  private async ensureUnclassifiedCategories(
    tx: DrizzleTransaction,
    selected: SelectedRow[],
  ): Promise<void> {
    const ids = new Set(selected.map((entry) => entry.categoryId));
    const requested = Object.values(UNCLASSIFIED_CATEGORIES)
      .filter((category) => ids.has(category.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (!requested.length) return;
    await tx
      .insert(schema.categories)
      .values(
        requested.map((category) => ({
          ...category,
          workspaceId: null,
          isSystemCategory: true,
          isHidden: false,
        })),
      )
      .onConflictDoNothing({ target: schema.categories.id });
    const found = await tx
      .select()
      .from(schema.categories)
      .where(
        inArray(
          schema.categories.id,
          requested.map((category) => category.id),
        ),
      )
      .for('share');
    for (const expected of requested) {
      const actual = found.find((category) => category.id === expected.id);
      if (
        actual?.workspaceId !== null ||
        !actual.isSystemCategory ||
        actual.isHidden ||
        actual.name !== expected.name ||
        actual.type !== expected.type ||
        actual.parentId !== null
      )
        throw new StatementRowDecisionError();
    }
  }

  private async assertMembership(
    tx: DrizzleTransaction,
    request: StatementCommitRequest,
  ): Promise<void> {
    const [membership] = await tx
      .select({ role: schema.workspaceUsers.role })
      .from(schema.workspaceUsers)
      .where(
        and(
          eq(schema.workspaceUsers.workspaceId, request.workspaceId),
          eq(schema.workspaceUsers.userId, request.actorId),
        ),
      )
      .for('share');
    if (
      !membership ||
      ![UserRole.OWNER, UserRole.ADMIN, UserRole.USER].includes(
        membership.role as UserRole,
      )
    )
      throw new UnauthorizedError();
  }

  private async lockAccount(
    tx: DrizzleTransaction,
    request: StatementCommitRequest,
    transfers: TransferRow[],
  ): Promise<LockedAccount> {
    const ids = [
      ...new Set([
        request.accountId,
        ...transfers.map((item) => item.investmentAccountId),
      ]),
    ].sort();
    const rows = await tx
      .select({
        id: schema.accounts.id,
        balance: schema.accounts.balance,
        type: schema.accounts.type,
      })
      .from(schema.accounts)
      .where(
        and(
          inArray(schema.accounts.id, ids),
          eq(schema.accounts.workspaceId, request.workspaceId),
        ),
      )
      .orderBy(schema.accounts.id)
      .for('update', { of: schema.accounts });
    if (rows.length !== ids.length) throw new UnauthorizedError();
    const checking = rows.find((row) => row.id === request.accountId);
    if (
      !checking ||
      checking.type !== AccountType.CHECKING ||
      !Number.isSafeInteger(checking.balance)
    )
      throw new StatementRowDecisionError();
    const investments = new Map<string, number>();
    for (const row of rows) {
      if (row.id === request.accountId) continue;
      if (
        row.type !== AccountType.INVESTMENT ||
        !Number.isSafeInteger(row.balance) ||
        row.balance < 0
      )
        throw new StatementRowDecisionError();
      investments.set(row.id, row.balance);
    }
    if (
      transfers.some((item) => item.investmentAccountId === request.accountId)
    )
      throw new StatementRowDecisionError();
    const [workspace] = await tx
      .select({ timezone: schema.workspaces.timezone })
      .from(schema.workspaces)
      .where(eq(schema.workspaces.id, request.workspaceId))
      .for('share');
    if (!workspace) throw new UnauthorizedError();
    return {
      balance: checking.balance,
      timezone: workspace.timezone,
      investments,
    };
  }

  private validateInvestmentBalances(
    account: LockedAccount,
    transfers: TransferRow[],
  ): void {
    const choices = new Map<string, string>();
    for (const item of transfers) {
      if (
        account.investments.get(item.investmentAccountId) !==
        item.expectedInvestmentBalanceCents
      )
        throw new StatementBalanceChangedError();
      const signature = JSON.stringify([
        item.investmentBalanceMode,
        item.expectedInvestmentBalanceCents,
      ]);
      const prior = choices.get(item.investmentAccountId);
      if (prior && prior !== signature) throw new StatementRowDecisionError();
      choices.set(item.investmentAccountId, signature);
    }
  }

  private async verifyPreview(
    tx: DrizzleTransaction,
    request: StatementCommitRequest,
    account: LockedAccount,
    rows: ParsedRow[],
    linked: LinkedRow[],
  ): Promise<void> {
    if (linked.length) {
      const locked = await tx
        .select({ id: schema.transactions.id })
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.workspaceId, request.workspaceId),
            inArray(
              schema.transactions.id,
              linked.map((entry) => entry.transactionId),
            ),
          ),
        )
        .orderBy(schema.transactions.id)
        .for('share');
      if (locked.length !== linked.length)
        throw new StatementRowDecisionError();
    }
    const range = expandedStatementDateRange(rows);
    if (!range) throw new StatementRowDecisionError();
    const candidates = await this.drizzle.runWithin(tx, () =>
      this.candidates.findCandidates({
        workspaceId: request.workspaceId,
        accountId: request.accountId,
        timezone: account.timezone,
        ...range,
      }),
    );
    const matched = groupStatementMatches(rows, candidates);
    const suggestions = await this.drizzle.runWithin(tx, () =>
      this.merchants.findLatest({
        workspaceId: request.workspaceId,
        keys: merchantLookupKeys(matched),
      }),
    );
    const current = statementPreviewFingerprint({
      workspaceId: request.workspaceId,
      accountId: request.accountId,
      balanceCents: BigInt(account.balance),
      timezone: account.timezone,
      file: request.file,
      candidates,
      suggestions,
      historyVersion: (
        await tx
          .select({ value: count() })
          .from(schema.statementImportBatches)
          .where(
            and(
              eq(schema.statementImportBatches.accountId, request.accountId),
              eq(
                schema.statementImportBatches.fileHash,
                createHash('sha256').update(request.file).digest('hex'),
              ),
              eq(schema.statementImportBatches.status, 'modified'),
            ),
          )
      )[0].value,
    });
    const reviewedFingerprint = this.tokens.verify(
      request.reviewToken,
      request,
    );
    if (current !== reviewedFingerprint)
      throw new StatementPreviewChangedError();
    const decisions = new Map(
      request.decisions.map((decision) => [decision.nativeId, decision]),
    );
    const suggestionMap = new Map(
      suggestions.map(({ merchantKey, type, categoryId }) => [
        JSON.stringify([merchantKey, type]),
        categoryId,
      ]),
    );
    for (const row of matched) {
      const decision = decisions.get(row.nativeId);
      if (decision?.categorySource === 'merchant_history') {
        const key = merchantLookupKey(row);
        if (
          !key ||
          suggestionMap.get(JSON.stringify([key.merchantKey, key.type])) !==
            decision.categoryId
        )
          throw new StatementRowDecisionError();
      }
      assertReviewedDecision(row, decision);
    }
  }

  private async validateCategories(
    tx: DrizzleTransaction,
    workspaceId: string,
    selected: SelectedRow[],
  ): Promise<void> {
    if (!selected.length) return;
    const ids = [...new Set(selected.map((entry) => entry.categoryId))];
    const categories = await tx
      .select()
      .from(schema.categories)
      .where(
        and(
          inArray(schema.categories.id, ids),
          or(
            eq(schema.categories.workspaceId, workspaceId),
            and(
              isNull(schema.categories.workspaceId),
              eq(schema.categories.isSystemCategory, true),
            ),
          ),
          eq(schema.categories.isHidden, false),
        ),
      )
      .for('share');
    const byId = new Map(categories.map((category) => [category.id, category]));
    for (const entry of selected) {
      const category = byId.get(entry.categoryId);
      const type =
        entry.row.amountCents > 0
          ? TransactionType.INCOME
          : TransactionType.EXPENSE;
      if (
        category?.type !== type ||
        SYSTEM_CATEGORY_LIST.some((system) => system.id === category.id)
      )
        throw new StatementRowDecisionError();
    }
  }

  private async persist(
    tx: DrizzleTransaction,
    request: StatementCommitRequest,
    account: LockedAccount,
    bank: 'inter' | 'nubank',
    fileHash: string,
    selected: SelectedRow[],
    linked: LinkedRow[],
    transfers: TransferRow[],
  ): Promise<StatementCommitResult> {
    const batchId = randomUUID();
    const today = this.date.format(
      this.date.now(),
      'YYYY-MM-DD',
      account.timezone,
    );
    if (
      [...selected, ...linked, ...transfers].some(
        (entry) => entry.row.date > today,
      )
    )
      throw new StatementFutureDateError();
    const dates = new Map<string, Date>();
    const values = selected.map(
      ({ row, categoryId, categorySource, rowNumber, sourceKey }) => {
        const id = randomUUID();
        const date =
          dates.get(row.date) ??
          this.date.startOfDay(row.date, account.timezone);
        dates.set(row.date, date);
        return {
          id,
          row,
          categoryId,
          categorySource,
          rowNumber,
          sourceKey,
          date,
          status: TransactionStatus.COMPLETED,
        };
      },
    );
    const net = values.reduce(
      (sum, entry) => sum + BigInt(entry.row.amountCents),
      0n,
    );
    const transferNet = transfers.reduce(
      (sum, entry) => sum + BigInt(entry.row.amountCents),
      0n,
    );
    const checkingNet = net + transferNet;
    const next =
      BigInt(account.balance) +
      (request.balanceMode === 'apply' ? checkingNet : 0n);
    const max = BigInt(Number.MAX_SAFE_INTEGER);
    if (next > max || next < -max || checkingNet > max || checkingNet < -max)
      throw new StatementRowDecisionError();
    await tx.insert(schema.statementImportBatches).values({
      id: batchId,
      accountId: request.accountId,
      actorId: request.actorId,
      fileHash,
      bank,
      status: 'committed',
      expiresAt: new Date(),
    });
    await tx.insert(schema.statementCacheInvalidations).values({
      id: batchId,
      workspaceId: request.workspaceId,
    });
    await tx
      .insert(schema.statementImportRevisions)
      .values({ workspaceId: request.workspaceId, revision: batchId })
      .onConflictDoUpdate({
        target: schema.statementImportRevisions.workspaceId,
        set: { revision: batchId },
      });
    await insertImportedStatementRows({ tx, request, batchId, values });
    const transferValues = transfers.map((entry) => ({
      ...entry,
      id: randomUUID(),
      date:
        dates.get(entry.row.date) ??
        this.date.startOfDay(entry.row.date, account.timezone),
    }));
    for (let index = 0; index < transferValues.length; index += 500) {
      const chunk = transferValues.slice(index, index + 500);
      await tx.insert(schema.transactions).values(
        chunk.map((entry) => ({
          id: entry.id,
          workspaceId: request.workspaceId,
          accountId:
            entry.row.amountCents < 0
              ? request.accountId
              : entry.investmentAccountId,
          destinationAccountId:
            entry.row.amountCents < 0
              ? entry.investmentAccountId
              : request.accountId,
          categoryId: SYSTEM_CATEGORY.TRANSFER.id,
          title: entry.row.description,
          amount: Math.abs(entry.row.amountCents),
          date: entry.date,
          type: TransactionType.TRANSFER,
          status: TransactionStatus.COMPLETED,
          createdBy: request.actorId,
        })),
      );
      await tx.insert(schema.statementImportRows).values(
        chunk.map((entry) => ({
          batchId,
          accountId: request.accountId,
          rowNumber: entry.rowNumber,
          date: entry.row.date,
          amountCents: entry.row.amountCents,
          description: entry.row.description,
          sourceKey: entry.sourceKey,
          transactionId: entry.id,
          status: 'committed',
        })),
      );
    }
    const investmentDeltas = new Map<string, bigint>();
    for (const entry of transfers) {
      if (entry.investmentBalanceMode !== 'apply') continue;
      investmentDeltas.set(
        entry.investmentAccountId,
        (investmentDeltas.get(entry.investmentAccountId) ?? 0n) -
          BigInt(entry.row.amountCents),
      );
    }
    for (const [id, delta] of investmentDeltas) {
      const current = BigInt(account.investments.get(id) ?? 0);
      if (current + delta < 0n || current + delta > max)
        throw new StatementRowDecisionError();
      if (delta !== 0n)
        await applyBalanceMovement(tx, {
          accountId: id,
          delta,
          cause: BalanceMovementCause.STATEMENT_IMPORT,
          transactionId: null,
          actorId: request.actorId,
        });
    }
    for (let index = 0; index < linked.length; index += 500) {
      await tx.insert(schema.statementImportRows).values(
        linked.slice(index, index + 500).map((entry) => ({
          batchId,
          accountId: request.accountId,
          rowNumber: entry.rowNumber,
          date: entry.row.date,
          amountCents: entry.row.amountCents,
          description: entry.row.description,
          sourceKey: null,
          transactionId: entry.transactionId,
          status: 'skipped',
        })),
      );
    }
    if (request.balanceMode === 'apply' && checkingNet !== 0n)
      await applyBalanceMovement(tx, {
        accountId: request.accountId,
        delta: checkingNet,
        cause: BalanceMovementCause.STATEMENT_IMPORT,
        transactionId: null,
        actorId: request.actorId,
      });
    return {
      batchId,
      replayed: false,
      importedCount: selected.length + transfers.length,
      linkedCount: linked.length,
    };
  }
}
