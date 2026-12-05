import { MerchantLookupKey } from '@modules/statement-import/recognition/merchant-lookup';

export type MerchantCategory = MerchantLookupKey & { categoryId: string };

export abstract class StatementMerchantRepository {
  abstract findLatest(input: {
    workspaceId: string;
    keys: readonly MerchantLookupKey[];
  }): Promise<MerchantCategory[]>;
}
