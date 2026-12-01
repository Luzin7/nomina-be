import { makeTransaction } from '@modules/transaction/test-helpers/mock-factories';
import { TransactionPresenter } from './Transaction.presenter';

describe('TransactionPresenter', () => {
  it('includes createdBy and createdByName when present', () => {
    const transaction = makeTransaction({
      createdBy: 'user-1',
      createdByName: 'Ana Costa',
    });

    const result = TransactionPresenter.toHTTP(transaction);

    expect(result.createdBy).toBe('user-1');
    expect(result.createdByName).toBe('Ana Costa');
  });

  it('returns null createdBy and createdByName when unset', () => {
    const result = TransactionPresenter.toHTTP(makeTransaction());

    expect(result.createdBy).toBeNull();
    expect(result.createdByName).toBeNull();
  });
});
