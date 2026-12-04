import { DrizzleService } from '@infra/databases/drizzle/drizzle.service';
import { TransactionType } from '@constants/enums';
import { DrizzleStatementMerchantRepository } from './statement-merchant.repository';

describe('statement merchant repository', () => {
  it('does not expose merchant names when the query fails', async () => {
    const database = {
      withStatementTimeout: jest
        .fn()
        .mockRejectedValue(new Error('private merchant name')),
    } as unknown as DrizzleService;
    const repository = new DrizzleStatementMerchantRepository(database);
    await expect(
      repository.findLatest({
        workspaceId: 'workspace',
        keys: [
          {
            merchantKey: 'private merchant name',
            type: TransactionType.EXPENSE,
          },
        ],
      }),
    ).rejects.toThrow('Não foi possível consultar o histórico de categorias.');
  });
});
