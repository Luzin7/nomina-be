import { normaliseMerchant } from './normalise-merchant';

describe('normaliseMerchant', () => {
  it('normalises case, accents and repeated whitespace', () => {
    expect(normaliseMerchant('  Café   CENTRAL ')).toBe('cafe central');
  });
});
