import { ListFrequentTransactionsController } from '@modules/transaction/features/list-frequent-transactions/list-frequent-transactions.controller';
import { ListFrequentTransactionsService } from '@modules/transaction/features/list-frequent-transactions/list-frequent-transactions.service';
import { CreateTransactionsBatchController } from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.controller';
import { CreateTransactionsBatchService } from '@modules/transaction/features/create-transactions-batch/create-transactions-batch.service';
import { SuggestCategoriesController } from '@modules/transaction/features/suggest-categories/suggest-categories.controller';
import { ResolveCategorySuggestionService } from '@modules/transaction/services/resolve-category-suggestion.service';
import { AccountModule } from '@modules/account/Account.module';
import { DatabaseModule } from '@infra/databases/Database.module';
import { UserModule } from '@modules/user/User.module';
import { WorkspaceModule } from '@modules/workspace/Workspace.module';
import { Module } from '@nestjs/common';
import { DateModule } from '@providers/date/Date.module';
import { CreateInstallmentPurchaseController } from './features/create-installment-purchase/create-installment-purchase.controller';
import { CreateInstallmentPurchaseService } from './features/create-installment-purchase/create-installment-purchase.service';
import { CreateRecurringTransactionController } from './features/create-recurring-transaction/create-recurring-transaction.controller';
import { CreateRecurringTransactionService } from './features/create-recurring-transaction/create-recurring-transaction.service';
import { CreateTransactionController } from './features/create-transaction/create-transaction.controller';
import { CreateTransactionService } from './features/create-transaction/create-transaction.service';
import { DeleteRecurringTransactionController } from './features/delete-recurring-transaction/delete-recurring-transaction.controller';
import { DeleteRecurringTransactionService } from './features/delete-recurring-transaction/delete-recurring-transaction.service';
import { DeleteTransactionController } from './features/delete-transaction/delete-transaction.controller';
import { DeleteTransactionService } from './features/delete-transaction/delete-transaction.service';
import { FindRecurringTransactionController } from './features/find-recurring-transaction/find-recurring-transaction.controller';
import { FindRecurringTransactionService } from './features/find-recurring-transaction/find-recurring-transaction.service';
import { FindTransactionController } from './features/find-transaction/find-transaction.controller';
import { FindTransactionByIdService } from './features/find-transaction/find-transaction.handle';
import { ListRecurringTransactionsController } from './features/list-recurring-transactions/list-recurring-transactions.controller';
import { ListRecurringTransactionsService } from './features/list-recurring-transactions/list-recurring-transactions.service';
import { ListTransactionController } from './features/list-transaction/list-transaction.controller';
import { ListTransactionTotalsController } from './features/list-transaction-totals/list-transaction-totals.controller';
import { ListTransactionTotalsService } from './features/list-transaction-totals/list-transaction-totals.service';
import { ListTransactionsService } from './features/list-transaction/list-transaction.service';
import { RecurringSummaryController } from './features/recurring-summary/recurring-summary.controller';
import { RecurringSummaryService } from './features/recurring-summary/recurring-summary.service';
import { SetTransactionStatusController } from './features/set-transaction-status/set-transaction-status.controller';
import { SetTransactionStatusService } from './features/set-transaction-status/set-transaction-status.service';
import { AcceptRecurringSuggestionController } from './features/recurring-suggestions/accept-recurring-suggestion.controller';
import { AcceptRecurringSuggestionService } from './features/recurring-suggestions/accept-recurring-suggestion.service';
import { DismissRecurringSuggestionController } from './features/recurring-suggestions/dismiss-recurring-suggestion.controller';
import { DetectRecurringSuggestionsService } from './features/recurring-suggestions/detect-recurring-suggestions.service';
import { DismissRecurringSuggestionService } from './features/recurring-suggestions/dismiss-recurring-suggestion.service';
import { ListRecurringSuggestionsController } from './features/recurring-suggestions/list-recurring-suggestions.controller';
import { ListRecurringSuggestionsService } from './features/recurring-suggestions/list-recurring-suggestions.service';
import { MarkRecurringSuggestionsShownController } from './features/recurring-suggestions/mark-recurring-suggestions-shown.controller';
import { MarkRecurringSuggestionsShownService } from './features/recurring-suggestions/mark-recurring-suggestions-shown.service';
import { RecurringSuggestionDetectionDispatcher } from './features/recurring-suggestions/recurring-suggestion-detection.dispatcher';
import { ToggleActiveRecurringTransactionController } from './features/toggle-active-recurring-transaction/toggle-active-recurring-transaction.controller';
import { ToggleActiveRecurringTransactionService } from './features/toggle-active-recurring-transaction/toggle-active-recurring-transaction.service';
import { UpdateRecurringTransactionController } from './features/update-recurring-transaction/update-recurring-transaction.controller';
import { UpdateRecurringTransactionService } from './features/update-recurring-transaction/update-recurring-transaction.service';
import { UpdateTransactionController } from './features/update-transaction/update-transaction.controller';
import { UpdateTransactionService } from './features/update-transaction/update-transaction.service';
import { AutoPayCardInvoicesJobController } from './jobs/auto-pay-card-invoices/auto-pay-card-invoices.controller';
import { AutoPayCardInvoicesJobService } from './jobs/auto-pay-card-invoices/auto-pay-card-invoices.service';
import { DetectRecurringSuggestionsJobController } from './jobs/detect-recurring-suggestions/detect-recurring-suggestions.controller';
import { DetectRecurringSuggestionsJobService } from './jobs/detect-recurring-suggestions/detect-recurring-suggestions.service';
import { GenerateRecurringTransactionsJobController } from './jobs/generate-recurring-transactions/generate-recurring-transactions.controller';
import { GenerateRecurringTransactionsJobService } from './jobs/generate-recurring-transactions/generate-recurring-transactions.service';
import { ReconcileBalancesJobController } from './jobs/reconcile-balances/reconcile-balances.controller';
import { ReconcileBalancesJobService } from './jobs/reconcile-balances/reconcile-balances.service';
import { SettleCardInstallmentsJobController } from './jobs/settle-card-installments/settle-card-installments.controller';
import { SettleCardInstallmentsJobService } from './jobs/settle-card-installments/settle-card-installments.service';
import { CalculateNextGenerationDateService } from './services/calculate-next-generation-date.service';
import { NextGenerationDateCalculator } from './services/contracts/NextGenerationDateCalculator';

@Module({
  controllers: [
    ListFrequentTransactionsController,
    CreateTransactionsBatchController,
    SuggestCategoriesController,
    CreateTransactionController,
    DeleteTransactionController,
    ListTransactionController,
    ListTransactionTotalsController,
    ListRecurringTransactionsController,
    FindTransactionController,
    UpdateTransactionController,
    SetTransactionStatusController,
    CreateRecurringTransactionController,
    CreateInstallmentPurchaseController,
    GenerateRecurringTransactionsJobController,
    ReconcileBalancesJobController,
    SettleCardInstallmentsJobController,
    AutoPayCardInvoicesJobController,
    DetectRecurringSuggestionsJobController,
    UpdateRecurringTransactionController,
    DeleteRecurringTransactionController,
    RecurringSummaryController,
    FindRecurringTransactionController,
    ToggleActiveRecurringTransactionController,
    ListRecurringSuggestionsController,
    AcceptRecurringSuggestionController,
    DismissRecurringSuggestionController,
    MarkRecurringSuggestionsShownController,
  ],
  imports: [
    DatabaseModule,
    UserModule,
    WorkspaceModule,
    DateModule,
    AccountModule,
  ],
  providers: [
    ListFrequentTransactionsService,
    CreateTransactionsBatchService,
    ResolveCategorySuggestionService,
    CreateTransactionService,
    DeleteTransactionService,
    FindTransactionByIdService,
    ListTransactionsService,
    ListTransactionTotalsService,
    UpdateTransactionService,
    SetTransactionStatusService,
    CreateRecurringTransactionService,
    CreateInstallmentPurchaseService,
    UpdateRecurringTransactionService,
    DeleteRecurringTransactionService,
    ListRecurringTransactionsService,
    FindRecurringTransactionService,
    RecurringSummaryService,
    ToggleActiveRecurringTransactionService,
    ListRecurringSuggestionsService,
    AcceptRecurringSuggestionService,
    DismissRecurringSuggestionService,
    MarkRecurringSuggestionsShownService,
    DetectRecurringSuggestionsService,
    RecurringSuggestionDetectionDispatcher,
    {
      provide: NextGenerationDateCalculator,
      useClass: CalculateNextGenerationDateService,
    },
    GenerateRecurringTransactionsJobService,
    ReconcileBalancesJobService,
    SettleCardInstallmentsJobService,
    AutoPayCardInvoicesJobService,
    DetectRecurringSuggestionsJobService,
  ],
})
export class TransactionModule {}
