import { parseOfxStatement } from './ofx-statement';

const ofx = (bank: string, rows: string) =>
  Buffer.from(
    `OFXHEADER:100\nVERSION:102\n\n<OFX><BANKACCTFROM><BANKID>${bank}\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST>${rows}</BANKTRANLIST></OFX>`,
  );
const row = (id: string, extra = '') =>
  `<STMTTRN><DTPOSTED>20261130\n<TRNAMT>-84.90\n<FITID>${id}\n<MEMO>Mercado &amp; cia\n${extra}</STMTTRN>`;

describe('OFX statement', () => {
  it('rejects oversized descriptions and identifiers without accepting partial data', () => {
    expect(() => parseOfxStatement(ofx('077', row('x'.repeat(257))))).toThrow();
    const longMemo = row('1').replace('Mercado &amp; cia', 'x'.repeat(1025));
    expect(() => parseOfxStatement(ofx('077', longMemo))).toThrow();
  });
  it.each([
    ['077', 'inter'],
    ['0260', 'nubank'],
  ])('reads checking account rows for %s', (bank, expected) => {
    expect(parseOfxStatement(ofx(bank, row('1')))).toEqual({
      bank: expected,
      rows: [
        {
          date: '2026-11-30',
          amountCents: -8490,
          nativeId: '1',
          description: 'Mercado & cia',
        },
      ],
    });
  });

  it('rejects incomplete transactions and missing identifiers', () => {
    expect(() =>
      parseOfxStatement(ofx('077', '<STMTTRN><TRNAMT>3.00')),
    ).toThrow();
    expect(() => parseOfxStatement(ofx('077', row('')))).toThrow();
  });

  it('rejects duplicate required fields', () => {
    expect(() =>
      parseOfxStatement(ofx('077', row('1', '<TRNAMT>1.00\n'))),
    ).toThrow();
  });

  it('rejects unsupported institutions and account types', () => {
    expect(() => parseOfxStatement(ofx('999', row('1')))).toThrow();
    expect(() => parseOfxStatement(ofx('constructor', row('1')))).toThrow();
    expect(() =>
      parseOfxStatement(
        Buffer.from(
          ofx('077', row('1')).toString().replace('CHECKING', 'CREDITCARD'),
        ),
      ),
    ).toThrow();
  });

  it('rejects malformed transaction tags instead of reporting an empty statement', () => {
    expect(() =>
      parseOfxStatement(
        ofx('077', row('1').replace('<STMTTRN>', '<STMTTRN >')),
      ),
    ).toThrow();
    expect(() =>
      parseOfxStatement(ofx('077', row('1') + '<STMTTRN')),
    ).toThrow();
    expect(() =>
      parseOfxStatement(ofx('077', '<STMTTRN bad' + row('1'))),
    ).toThrow();
  });

  it('rejects transactions outside the bank transaction list', () => {
    const valid = ofx('077', row('1'))
      .toString()
      .replace('</BANKTRANLIST>', '</BANKTRANLIST>' + row('2'));
    expect(() => parseOfxStatement(Buffer.from(valid))).toThrow();
  });

  it('rejects duplicate transaction identifiers in the same file', () => {
    expect(() => parseOfxStatement(ofx('077', row('1') + row('1')))).toThrow();
  });

  it('rejects entity declarations and oversized files', () => {
    expect(() =>
      parseOfxStatement(
        Buffer.from('<!DOCTYPE OFX [<!ENTITY x SYSTEM "file:///etc/passwd">]>'),
      ),
    ).toThrow();
    expect(() =>
      parseOfxStatement(Buffer.alloc(10 * 1024 * 1024 + 1)),
    ).toThrow();
  });

  it('distinguishes an empty statement from malformed content', () => {
    expect(parseOfxStatement(ofx('077', '')).rows).toEqual([]);
    expect(() => parseOfxStatement(Buffer.from('not ofx'))).toThrow();
  });
});
