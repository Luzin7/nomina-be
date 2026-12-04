type Row = { description: string; amountCents: number };
export type StatementRowAlert =
  | 'possible_card_payment'
  | 'possible_own_transfer'
  | 'possible_investment_movement';

export function statementRowAlerts(row: Row): StatementRowAlert[] {
  const description = row.description
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const alerts: StatementRowAlert[] = [];
  if (
    row.amountCents < 0 &&
    /\bPAG(?:AMENTO|TO)\s+(?:DE\s+)?FATURA\b/.test(description)
  )
    alerts.push('possible_card_payment');
  if (/\bTRANSFERENCIA\s+(?:ENTRE\s+CONTAS|PROPRIA)\b/.test(description))
    alerts.push('possible_own_transfer');
  if (/\b(?:APLICACAO|RESGATE|CREDITO\s+EVENTO\s+B3)\s*:/.test(description))
    alerts.push('possible_investment_movement');
  return alerts;
}
