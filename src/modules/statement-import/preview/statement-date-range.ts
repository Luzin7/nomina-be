type Dated = { date: string };

export function adjacentStatementDay(date: string, offset: -1 | 1): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  const result = value.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(result) && !result.startsWith('0000-')
    ? result
    : date;
}

export function expandedStatementDateRange(
  rows: readonly Dated[],
): { startDate: string; endDate: string } | null {
  if (!rows.length) return null;
  let startDate = rows[0].date;
  let endDate = rows[0].date;
  for (const row of rows) {
    if (row.date < startDate) startDate = row.date;
    if (row.date > endDate) endDate = row.date;
  }
  return {
    startDate: adjacentStatementDay(startDate, -1),
    endDate: adjacentStatementDay(endDate, 1),
  };
}
