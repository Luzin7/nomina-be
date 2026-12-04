import { parseStatementAmount, parseStatementDate } from './statement-values';

describe('statement values', () => {
  it('rejects an oversized amount before converting it to an integer', () => {
    expect(() => parseStatementAmount(`${'0'.repeat(100_000)}1`)).toThrow();
  });
  it.each([
    ['1500.00', 150000],
    ['-84.90', -8490],
    ['0.01', 1],
    ['-0.00', 0],
    ['42', 4200],
  ])('parses %s as %i cents', (value, expected) => {
    expect(parseStatementAmount(value)).toBe(expected);
  });

  it.each(['', '1.001', '1,50', '1e4', '90071992547410.00', 'NaN'])(
    'rejects invalid amount %s',
    (value) => {
      expect(() => parseStatementAmount(value)).toThrow();
    },
  );

  it.each([
    ['20261130', '2026-11-30'],
    ['20261201000000[-3:BRT]', '2026-12-01'],
    ['20261201235959.999[+14:UTC]', '2026-12-01'],
    ['20240229', '2024-02-29'],
  ])('preserves the civil date in %s', (value, expected) => {
    expect(parseStatementDate(value)).toBe(expected);
  });

  it.each([
    '20260229',
    '00000101',
    '20261301',
    '20261131',
    '2026-11-30',
    '20261130garbage',
    '20261130256000[-3:BRT]',
    '20261130120000[99:GMT]',
    '20261130120000[+15:GMT]',
    '20261130235960',
    '20261130120000.1234',
    '20261130120000[+3:GMT]junk',
  ])('rejects invalid date %s', (value) => {
    expect(() => parseStatementDate(value)).toThrow();
  });
});
