import { statementRowAlerts } from './statement-row-alerts';

describe('statement row alerts', () => {
  it.each(['Pagamento Fatura', 'PAGTO DE FATURA', 'Pagamento fatura cartão'])(
    'flags %s as a possible card payment',
    (description) => {
      expect(statementRowAlerts({ description, amountCents: -100 })).toEqual([
        'possible_card_payment',
      ]);
    },
  );

  it('flags a possible transfer without deciding the counterparty', () => {
    expect(
      statementRowAlerts({
        description: 'Transferência entre contas',
        amountCents: 100,
      }),
    ).toEqual(['possible_own_transfer']);
  });

  it('does not classify refunds or similar unrelated terms as payments', () => {
    expect(
      statementRowAlerts({ description: 'Pagamento fatura', amountCents: 100 }),
    ).toEqual([]);
    expect(
      statementRowAlerts({
        description: 'Faturamento mensal',
        amountCents: -100,
      }),
    ).toEqual([]);
  });
});
