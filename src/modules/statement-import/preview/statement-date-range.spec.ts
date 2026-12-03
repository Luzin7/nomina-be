import {
  adjacentStatementDay,
  expandedStatementDateRange,
} from './statement-date-range';

describe('statement comparison dates', () => {
  it('crosses month and year boundaries as civil dates', () => {
    expect(
      expandedStatementDateRange([
        { date: '2026-01-01' },
        { date: '2026-12-31' },
      ]),
    ).toEqual({ startDate: '2025-12-31', endDate: '2027-01-01' });
    expect(adjacentStatementDay('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('stays within supported four-digit years', () => {
    expect(adjacentStatementDay('0001-01-01', -1)).toBe('0001-01-01');
    expect(adjacentStatementDay('9999-12-31', 1)).toBe('9999-12-31');
    expect(expandedStatementDateRange([])).toBeNull();
  });
});
