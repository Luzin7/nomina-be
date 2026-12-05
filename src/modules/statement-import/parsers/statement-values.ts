import { InvalidStatementValueError } from '@modules/statement-import/errors/invalid-statement-value.error';

const AMOUNT_PATTERN = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;
const MAX_AMOUNT_LENGTH = 32;
const DATE_PATTERN =
  /^(\d{4})(\d{2})(\d{2})(?:(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?:\.\d{1,3})?(?:\[[+-]?(?:1[0-4]|\d)(?::[A-Za-z]+)?\])?)?$/;

export function parseStatementAmount(value: string): number {
  const normalized = value.trim();
  if (normalized.length > MAX_AMOUNT_LENGTH)
    throw new InvalidStatementValueError();
  const match = AMOUNT_PATTERN.exec(normalized);
  if (!match) throw new InvalidStatementValueError();

  const cents =
    BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER))
    throw new InvalidStatementValueError();
  if (cents === 0n) return 0;

  return Number(match[1] ? -cents : cents);
}

export function parseStatementDate(value: string): string {
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) throw new InvalidStatementValueError();

  const [, year, month, day] = match;
  if (year === '0000') throw new InvalidStatementValueError();
  const date = `${year}-${month}-${day}`;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new InvalidStatementValueError();
  }

  return date;
}
