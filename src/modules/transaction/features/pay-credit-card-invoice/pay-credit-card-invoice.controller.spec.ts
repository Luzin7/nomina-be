import { TransactionPresenter } from '@modules/transaction/presenters/Transaction.presenter';
import { right } from '@shared/core/errors/Either';
import { PayCreditCardInvoiceController } from './pay-credit-card-invoice.controller';
import { PayCreditCardInvoiceService } from './pay-credit-card-invoice.service';

describe('PayCreditCardInvoiceController', () => {
  it('passes the idempotency key to the payment service', async () => {
    const transaction = {};
    const service = {
      execute: jest.fn().mockResolvedValue(right(transaction)),
    };
    jest.spyOn(TransactionPresenter, 'toHTTP').mockReturnValue({} as never);
    const controller = new PayCreditCardInvoiceController(
      service as unknown as PayCreditCardInvoiceService,
    );
    const body = {
      sourceAccountId: 'source',
      amount: 10_000,
      month: 11,
      year: 2026,
    };

    await controller.handle(
      { workspaceId: 'workspace', sub: 'user' } as never,
      'card',
      'key-1',
      body,
    );

    expect(service.execute).toHaveBeenCalledWith({
      ...body,
      workspaceId: 'workspace',
      sub: 'user',
      creditCardAccountId: 'card',
      idempotencyKey: 'key-1',
    });
    jest.restoreAllMocks();
  });
});
