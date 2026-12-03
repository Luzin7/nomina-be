import { type parseOfxStatement } from '@modules/statement-import/parsers/ofx-statement';
import { type StatementCandidate } from '@modules/statement-import/repositories/statement-candidate.repository';

type ParsedRow = ReturnType<typeof parseOfxStatement>['rows'][number];
type CandidateSummary = Pick<StatementCandidate, 'id' | 'title' | 'status'>;
type Match = {
  classification: 'new' | 'ambiguous';
  candidateCount: number;
  candidates: CandidateSummary[];
};
type MatchedRow = ParsedRow & { match: Match };

const MAX_CANDIDATE_DETAILS = 3;

function key(date: string, amountCents: number): string {
  return `${date}|${amountCents}`;
}

function candidateGroups(
  candidates: readonly StatementCandidate[],
): Map<string, Match> {
  const groups = new Map<string, Match>();
  for (const candidate of candidates) {
    const id = key(candidate.date, candidate.amountCents);
    const group = groups.get(id) ?? {
      classification: 'ambiguous',
      candidateCount: 0,
      candidates: [],
    };
    group.candidateCount += 1;
    if (group.candidates.length < MAX_CANDIDATE_DETAILS) {
      group.candidates.push({
        id: candidate.id,
        title: candidate.title,
        status: candidate.status,
      });
    }
    groups.set(id, group);
  }
  return groups;
}

export function groupStatementMatches(
  rows: readonly ParsedRow[],
  candidates: readonly StatementCandidate[],
): MatchedRow[] {
  const groups = candidateGroups(candidates);
  return rows.map((row) => ({
    ...row,
    match: groups.get(key(row.date, row.amountCents)) ?? {
      classification: 'new',
      candidateCount: 0,
      candidates: [],
    },
  }));
}
