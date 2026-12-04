import { InvalidStatementFileError } from '@modules/statement-import/errors/invalid-statement-file.error';
import { parseStatementAmount, parseStatementDate } from './statement-values';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 10_000;
const MAX_DESCRIPTION_LENGTH = 1024;
const MAX_IDENTIFIER_LENGTH = 256;
const BANKS = new Map<string, 'inter' | 'nubank'>([
  ['077', 'inter'],
  ['0260', 'nubank'],
]);

interface StatementRow {
  date: string;
  amountCents: number;
  nativeId: string;
  description: string;
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252', { fatal: true }).decode(bytes);
  }
}

function section(text: string, tag: string): string {
  const upper = text.toUpperCase();
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const start = upper.indexOf(open);
  const end = upper.indexOf(close, start + open.length);
  if (
    start < 0 ||
    end < 0 ||
    upper.indexOf(open, start + open.length) !== -1 ||
    upper.indexOf(close, end + close.length) !== -1
  ) {
    throw new InvalidStatementFileError();
  }
  return text.slice(start + open.length, end);
}

function field(text: string, tag: string, required = true): string {
  const regex = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'gi');
  const values = [...text.matchAll(regex)].map((match) => match[1].trim());
  if (values.length > 1 || (required && (values.length !== 1 || !values[0]))) {
    throw new InvalidStatementFileError();
  }
  return values[0] ?? '';
}

function unescapeText(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (entity: string) => {
    const entities: Record<string, string> = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&apos;': "'",
    };
    return entities[entity];
  });
}

function parseRow(text: string): StatementRow {
  const description = field(text, 'MEMO', false) || field(text, 'NAME', false);
  const nativeId = field(text, 'FITID');
  if (
    !description ||
    description.length > MAX_DESCRIPTION_LENGTH ||
    nativeId.length > MAX_IDENTIFIER_LENGTH
  )
    throw new InvalidStatementFileError();
  return {
    date: parseStatementDate(field(text, 'DTPOSTED')),
    amountCents: parseStatementAmount(field(text, 'TRNAMT')),
    nativeId,
    description: unescapeText(description),
  };
}

function parseRows(text: string): StatementRow[] {
  const upper = text.toUpperCase();
  const rows: StatementRow[] = [];
  const ids = new Set<string>();
  let cursor = 0;
  while (cursor < text.length) {
    const start = upper.indexOf('<STMTTRN>', cursor);
    const danglingEnd = upper.indexOf('</STMTTRN>', cursor);
    if (start < 0 && danglingEnd < 0) {
      const remaining = upper.slice(cursor);
      if (remaining.includes('<STMTTRN') || remaining.includes('</STMTTRN'))
        throw new InvalidStatementFileError();
      break;
    }
    if (start < 0 || danglingEnd < start || rows.length >= MAX_ROWS)
      throw new InvalidStatementFileError();
    const skipped = upper.slice(cursor, start);
    if (skipped.includes('<STMTTRN') || skipped.includes('</STMTTRN'))
      throw new InvalidStatementFileError();
    const nestedStart = upper.indexOf('<STMTTRN>', start + 9);
    if (danglingEnd < 0 || (nestedStart >= 0 && nestedStart < danglingEnd))
      throw new InvalidStatementFileError();
    const row = parseRow(text.slice(start + 9, danglingEnd));
    if (ids.has(row.nativeId)) throw new InvalidStatementFileError();
    ids.add(row.nativeId);
    rows.push(row);
    cursor = danglingEnd + 10;
  }
  return rows;
}

export function parseOfxStatement(bytes: Uint8Array): {
  bank: 'inter' | 'nubank';
  rows: StatementRow[];
} {
  if (bytes.length === 0 || bytes.length > MAX_BYTES)
    throw new InvalidStatementFileError();
  const text = decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new InvalidStatementFileError();
  const ofx = section(text, 'OFX');
  const account = section(ofx, 'BANKACCTFROM');
  const bank = BANKS.get(field(account, 'BANKID'));
  if (!bank || field(account, 'ACCTTYPE') !== 'CHECKING')
    throw new InvalidStatementFileError();
  const list = section(ofx, 'BANKTRANLIST');
  const upper = ofx.toUpperCase();
  const start = upper.indexOf('<BANKTRANLIST>');
  const end = upper.indexOf('</BANKTRANLIST>') + '</BANKTRANLIST>'.length;
  const outside = upper.slice(0, start) + upper.slice(end);
  if (/<\/?STMTTRN(?=[>\s/]|$)/.test(outside))
    throw new InvalidStatementFileError();
  return { bank, rows: parseRows(list) };
}
