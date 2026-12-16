import { CreateTransactionsBatchPipe } from './create-transactions-batch.dto';

const item = {
  accountId: 'dc2a4887-3663-421d-839b-2b35be9ccfec',
  title: 'Café',
  amount: 4850,
  date: '2026-12-15',
  type: 'EXPENSE',
};
describe('CreateTransactionsBatchPipe', () => {
  it('accepts a positive amount in cents', () =>
    expect(
      CreateTransactionsBatchPipe.transform({ items: [item] }).items[0].amount,
    ).toBe(4850n));
  it.each([
    { items: [] },
    { items: Array(201).fill(item) },
    { items: [{ ...item, amount: -1 }] },
    { items: [{ ...item, amount: '10000000000' }] },
    { items: [{ ...item, type: 'TRANSFER' }] },
  ])('rejects invalid batches', (input) =>
    expect(() => CreateTransactionsBatchPipe.transform(input)).toThrow(),
  );
});
