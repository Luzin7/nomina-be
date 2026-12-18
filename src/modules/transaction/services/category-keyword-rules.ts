import { normaliseMerchant } from '@shared/utils/normalise-merchant';

const EXPENSE_RULES: ReadonlyArray<{
  category: string;
  keywords: readonly string[];
}> = [
  { category: 'Delivery', keywords: ['ifood', 'rappi'] },
  { category: 'App/Corrida', keywords: ['uber', '99 taxi', '99app'] },
  { category: 'Café/Padaria', keywords: ['padaria', 'cafe', 'cafeteria'] },
  { category: 'Farmácia', keywords: ['farmacia', 'drogaria'] },
  {
    category: 'Supermercado',
    keywords: ['supermercado', 'mercado', 'atacadao'],
  },
  { category: 'Restaurante', keywords: ['restaurante', 'churrascaria'] },
  { category: 'Combustível', keywords: ['posto', 'combustivel'] },
];

export function suggestCategoryNameByKeyword(
  title: string,
  type: string,
): string | null {
  if (type !== 'EXPENSE' && type !== 'INCOME') return null;
  const normalized = normaliseMerchant(title);
  if (
    ['cdb', 'resgate', 'aplicacao', 'rdb', 'tesouro', 'rendimento'].some(
      (keyword) => normalized.includes(keyword),
    )
  )
    return 'Investimentos';
  if (type !== 'EXPENSE') return null;
  return (
    EXPENSE_RULES.find((rule) =>
      rule.keywords.some((keyword) => normalized.includes(keyword)),
    )?.category ?? null
  );
}
