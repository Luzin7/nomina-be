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

  it.each([
    ['Aplicação: "Investimento"', -100],
    ['Resgate: "Investimento"', 100],
    ['Crédito evento B3: "Empresa"', 100],
  ])('flags %s for investment transfer review', (description, amountCents) => {
    expect(statementRowAlerts({ description, amountCents })).toEqual([
      'possible_investment_movement',
    ]);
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
