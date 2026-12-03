import { TransactionType } from '@constants/enums';

export const UNCLASSIFIED_CATEGORIES = {
  expense: {
    id: 'a90c080a-59cd-49af-9b03-77f43ebdaf03',
    name: 'A classificar',
    type: TransactionType.EXPENSE,
  },
  income: {
    id: '68030a8b-9af2-4bff-93a5-73502b81b9ca',
    name: 'A classificar',
    type: TransactionType.INCOME,
  },
} as const;
