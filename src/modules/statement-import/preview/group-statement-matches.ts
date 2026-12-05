import { type parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import { type StatementCandidate } from '@modules/statement-import/repositories/statement-candidate.repository';
import { adjacentStatementDay } from '@modules/statement-import/preview/statement-date-range';
import {
  statementRowAlerts,
  type StatementRowAlert,
} from '@modules/statement-import/recognition/statement-row-alerts';

type ParsedRow = ReturnType<typeof parseOfxStatement>['rows'][number];
type CandidateSummary = Pick<
  StatementCandidate,
  'id' | 'title' | 'status' | 'kind' | 'date'
>;
type Match = {
  classification: 'new' | 'ambiguous';
  candidateCount: number;
  candidates: CandidateSummary[];
  suspectedKinds: Array<StatementCandidate['kind']>;
};
type MatchedRow = ParsedRow & { match: Match; alerts: StatementRowAlert[] };

const MAX_CANDIDATE_DETAILS = 3;

function key(date: string, amountCents: number): string {
  return `${date}|${amountCents}`;
}

function candidateGroups(
  candidates: readonly StatementCandidate[],
  wanted: ReadonlySet<string>,
): Map<string, Match> {
  const groups = new Map<string, Match>();
  const adjacentDates = new Map<string, string[]>();
  for (const candidate of candidates) {
    const dates = candidateDates(candidate, adjacentDates);
    for (const date of dates)
      if (wanted.has(key(date, candidate.amountCents)))
        addCandidate(groups, candidate, date);
  }
  return groups;
}

function candidateDates(
  candidate: StatementCandidate,
  cache: Map<string, string[]>,
): string[] {
  if (candidate.kind === 'ordinary') return [candidate.date];
  const existing = cache.get(candidate.date);
  if (existing) return existing;
  const dates = [
    ...new Set([
      adjacentStatementDay(candidate.date, -1),
      candidate.date,
      adjacentStatementDay(candidate.date, 1),
    ]),
  ];
  cache.set(candidate.date, dates);
  return dates;
}

function addCandidate(
  groups: Map<string, Match>,
  candidate: StatementCandidate,
  date: string,
): void {
  const id = key(date, candidate.amountCents);
  const group = groups.get(id) ?? {
    classification: 'ambiguous',
    candidateCount: 0,
    candidates: [],
    suspectedKinds: [],
  };
  group.candidateCount += 1;
  if (!group.suspectedKinds.includes(candidate.kind))
    group.suspectedKinds.push(candidate.kind);
  if (group.candidates.length < MAX_CANDIDATE_DETAILS) {
    group.candidates.push({
      id: candidate.id,
      title: candidate.title,
      status: candidate.status,
      kind: candidate.kind,
      date: candidate.date,
    });
  }
  groups.set(id, group);
}

export function groupStatementMatches(
  rows: readonly ParsedRow[],
  candidates: readonly StatementCandidate[],
): MatchedRow[] {
  const groups = candidateGroups(
    candidates,
    new Set(rows.map((row) => key(row.date, row.amountCents))),
  );
  return rows.map((row) => ({
    ...row,
    alerts: statementRowAlerts(row),
    match: groups.get(key(row.date, row.amountCents)) ?? {
      classification: 'new',
      candidateCount: 0,
      candidates: [],
      suspectedKinds: [],
    },
  }));
}
