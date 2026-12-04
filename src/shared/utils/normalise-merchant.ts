export function normaliseMerchant(raw: string): string {
  return raw
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/\b(?:AGENCIA|CONTA)\s*:\s*\d+(?:-\d+)?/g, ' ')
    .replace(/\bIP\s*\(0\d+\)/g, ' ')
    .replace(/\b(?:CPF|CNPJ)\s*:?\s*/g, ' ')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, ' ')
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, ' ')
    .replace(/\bCP\s*:\s*\d+\s*-/g, ' ')
    .replace(/^\s*NO ESTABELECIMENTO\b/g, ' ')
    .replace(/\d{4,}/g, ' ')
    .replace(/\bTRANSFERENCIA\s+(?:RECEBIDA|ENVIADA)(?:\s+PELO)?\b/g, ' ')
    .replace(/\bCOMPRA\s+NO\s+DEBITO\b/g, ' ')
    .replace(/\bCREDITO\s+EVENTO\s+B3\s*:\s*"([^"]*)"/g, '$1')
    .replace(
      /\b(?:ENVIADO|RECEBIDO|EFETUADO|APLICACAO|RESGATE)\s*:\s*"([^"]*)"/g,
      '$1',
    )
    .replace(/\b(?:PIX|TED|DOC|COMPRA|PAGAMENTO|CARTAO)\b/g, ' ')
    .replace(/(?:^|\s):\s*"NO ESTABELECIMENTO\s+([^"]*)"/g, ' $1')
    .replace(/(?:^|\s)(?:(?:LTDA|ME|SA|EPP)\.?\s*)+$/g, ' ')
    .replace(/(?:^|\s)-(?:\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
