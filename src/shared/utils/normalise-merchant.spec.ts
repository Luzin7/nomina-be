import { normaliseMerchant } from './normalise-merchant';

describe('normaliseMerchant', () => {
  it.each([
    ['Compra no débito - Mercado Livre', 'MERCADO LIVRE'],
    ['Transferência Recebida - João da Silva', 'JOAO DA SILVA'],
    [
      'PIX Agência: 1 Conta: 12345-6 Maria Souza CPF 123.456.789-10',
      'MARIA SOUZA',
    ],
    ['TED Maria Souza LTDA', 'MARIA SOUZA'],
    [
      'Cp :31872495-Tatiane Cristine Accioly Tenorio',
      'TATIANE CRISTINE ACCIOLY TENORIO',
    ],
    ['No estabelecimento SAM S CLUB RECIFE4941', 'SAM S CLUB RECIFE'],
    ['Compra: "No estabelecimento Loja Exemplo"', 'LOJA EXEMPLO'],
    ['PIX 12345678900', ''],
    ['NETFLIX.COM', 'NETFLIX.COM'],
    ['ME AJUDA LTDA', 'ME AJUDA'],
    ['PIX Enviado: "João da Silva"', 'JOAO DA SILVA'],
    ['PIX Recebido: "Maria Souza"', 'MARIA SOUZA'],
    ['Aplicação: "Investimento Exemplo"', 'INVESTIMENTO EXEMPLO'],
    ['Resgate: "Investimento Exemplo"', 'INVESTIMENTO EXEMPLO'],
    ['Crédito evento B3: "Empresa Exemplo"', 'EMPRESA EXEMPLO'],
  ])('normalises %s', (input, expected) => {
    expect(normaliseMerchant(input)).toBe(expected);
  });
});
