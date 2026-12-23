import { NotificationDeliveryRepository } from '@modules/push/repositories/contracts/notification-delivery.repository';
import { NotificationDeliveryRepositoryImplementation } from '@infra/databases/drizzle/repositories/notification-delivery.repository';
import { PushDispatchRepository } from '@modules/push/repositories/contracts/push-dispatch.repository';
import { PushDispatchRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-dispatch.repository';
import { PushPreferenceRepository } from '@modules/push/repositories/contracts/push-preference.repository';
import { PushSubscriptionRepository } from '@modules/push/repositories/contracts/push-subscription.repository';
import { PushPreferenceRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-preference.repository';
import { PushSubscriptionRepositoryImplementation } from '@infra/databases/drizzle/repositories/push-subscription.repository';
import { FrequentRepository } from '@modules/transaction/features/list-frequent-transactions/frequent.repository';
import { FrequentRepositoryImplementation } from '@infra/databases/drizzle/repositories/frequent.repository';
import { CategorySuggestionRepository } from '@modules/transaction/services/contracts/CategorySuggestionRepository';
import { CategorySuggestionRepositoryImplementation } from '@infra/databases/drizzle/repositories/category-suggestion.repository';
import { AccountRepository } from '@modules/account/repositories/contracts/AccountRepository';
import { CardInvoiceRepository } from '@modules/account/repositories/contracts/CardInvoiceRepository';
import { BudgetRepository } from '@modules/budget/repositories/contracts/BudgetRepository';
import { CardInvoiceSettlementRepository } from '@modules/transaction/repositories/contracts/CardInvoiceSettlementRepository';
import { CardRecurrenceRepository } from '@modules/account/repositories/contracts/CardRecurrenceRepository';
import { CardCycleRepository } from '@modules/card-cycle/repositories/contracts/CardCycleRepository';
import { CategoryRepository } from '@modules/category/repositories/contracts/CategoryRepository';
import { GoalContributionRepository } from '@modules/goal/repositories/contracts/GoalContributionRepository';
import { GoalRepository } from '@modules/goal/repositories/contracts/GoalRepository';
import { MonthProjectionRepository } from '@modules/report/repositories/contracts/MonthProjectionRepository';
import { ReportRepository } from '@modules/report/repositories/contracts/ReportRepository';
import { SubscriptionRepository } from '@modules/subscription/repositories/contracts/SubscriptionRepository';
import { RecurringSuggestionRepository } from '@modules/transaction/repositories/contracts/RecurringSuggestionRepository';
import { RecurringTransactionRepository } from '@modules/transaction/repositories/contracts/RecurringTransactionRepository';
import { SpendableRepository } from '@modules/spendable/repositories/contracts/SpendableRepository';
import { ShoppingRepository } from '@modules/shopping/repositories/contracts/ShoppingRepository';
import { TransactionRepository } from '@modules/transaction/repositories/contracts/TransactionRepository';
import { AuthSessionsRepository } from '@modules/user/repositories/contracts/auth-session.repository';
import { RefreshTokensRepository } from '@modules/user/repositories/contracts/refresh-token.repository';
import { UserRepository } from '@modules/user/repositories/contracts/user.repository';
import { WorkspaceInviteRepository } from '@modules/workspace/repositories/contracts/WorkspaceInviteRepository';
import { WorkspaceRepository } from '@modules/workspace/repositories/contracts/WorkspaceRepository';
import { WorkspaceUserRepository } from '@modules/workspace/repositories/contracts/WorkspaceUserRepository';
import { Module } from '@nestjs/common';
import { DateModule } from '@providers/date/Date.module';
import {
  DrizzleProvider,
  DrizzleTokenProvider,
} from './drizzle/drizzle.provider';
import { DrizzleService } from './drizzle/drizzle.service';
import { AccountRepositoryImplementation } from './drizzle/repositories/account.repository';
import { AuthSessionRepositoryImplementation } from './drizzle/repositories/auth-session.repository';
import { BudgetRepositoryImplementation } from './drizzle/repositories/budget.repository';
import { CardRecurrenceRepositoryImplementation } from './drizzle/repositories/card-recurrence.repository';
import { CardCycleRepositoryImplementation } from './drizzle/repositories/card-cycle.repository';
import { CardInvoiceRepositoryImplementation } from './drizzle/repositories/card-invoice.repository';
import { CardInvoiceSettlementRepositoryImplementation } from './drizzle/repositories/card-invoice-settlement.repository';
import { CategoryRepositoryImplementation } from './drizzle/repositories/category.repository';
import { GoalContributionRepositoryImplementation } from './drizzle/repositories/goal-contribution.repository';
import { GoalRepositoryImplementation } from './drizzle/repositories/goal.repository';
import { MonthProjectionRepositoryImplementation } from './drizzle/repositories/month-projection.repository';
import { RecurringSuggestionRepositoryImplementation } from './drizzle/repositories/recurring-suggestion.repository';
import { RecurringTransactionRepositoryImplementation } from './drizzle/repositories/recurring-transaction.repository';
import { RefreshTokenRepositoryImplementation } from './drizzle/repositories/refresh-token.repository';
import { ReportRepositoryImplementation } from './drizzle/repositories/report.repository';
import { SpendableRepositoryImplementation } from './drizzle/repositories/spendable.repository';
import { ShoppingRepositoryImplementation } from './drizzle/repositories/shopping.repository';
import { SubscriptionRepositoryImplementation } from './drizzle/repositories/subscription.repository';
import { TransactionRepositoryImplementation } from './drizzle/repositories/transaction.repository';
import { UserRepositoryImplementation } from './drizzle/repositories/user.repository';
import { WorkspaceInviteRepositoryImplementation } from './drizzle/repositories/workspace-invite.repository';
import { WorkspaceUserRepositoryImplementation } from './drizzle/repositories/workspace-user.repository';
import { WorkspaceRepositoryImplementation } from './drizzle/repositories/workspace.repository';

@Module({
  imports: [DateModule],
  providers: [
    {
      provide: NotificationDeliveryRepository,
      useClass: NotificationDeliveryRepositoryImplementation,
    },
    {
      provide: PushDispatchRepository,
      useClass: PushDispatchRepositoryImplementation,
    },
    {
      provide: PushPreferenceRepository,
      useClass: PushPreferenceRepositoryImplementation,
    },
    {
      provide: PushSubscriptionRepository,
      useClass: PushSubscriptionRepositoryImplementation,
    },
    { provide: FrequentRepository, useClass: FrequentRepositoryImplementation },
    {
      provide: CategorySuggestionRepository,
      useClass: CategorySuggestionRepositoryImplementation,
    },
    DrizzleProvider,
    DrizzleTokenProvider,
    DrizzleService,
    {
      provide: UserRepository,
      useClass: UserRepositoryImplementation,
    },
    {
      provide: WorkspaceRepository,
      useClass: WorkspaceRepositoryImplementation,
    },
    {
      provide: WorkspaceUserRepository,
      useClass: WorkspaceUserRepositoryImplementation,
    },
    {
      provide: WorkspaceInviteRepository,
      useClass: WorkspaceInviteRepositoryImplementation,
    },
    {
      provide: RefreshTokensRepository,
      useClass: RefreshTokenRepositoryImplementation,
    },
    {
      provide: AuthSessionsRepository,
      useClass: AuthSessionRepositoryImplementation,
    },
    {
      provide: TransactionRepository,
      useClass: TransactionRepositoryImplementation,
    },
    {
      provide: MonthProjectionRepository,
      useClass: MonthProjectionRepositoryImplementation,
    },
    {
      provide: RecurringTransactionRepository,
      useClass: RecurringTransactionRepositoryImplementation,
    },
    {
      provide: RecurringSuggestionRepository,
      useClass: RecurringSuggestionRepositoryImplementation,
    },
    {
      provide: AccountRepository,
      useClass: AccountRepositoryImplementation,
    },
    {
      provide: CategoryRepository,
      useClass: CategoryRepositoryImplementation,
    },
    {
      provide: GoalRepository,
      useClass: GoalRepositoryImplementation,
    },
    {
      provide: GoalContributionRepository,
      useClass: GoalContributionRepositoryImplementation,
    },
    {
      provide: BudgetRepository,
      useClass: BudgetRepositoryImplementation,
    },
    {
      provide: SubscriptionRepository,
      useClass: SubscriptionRepositoryImplementation,
    },
    {
      provide: CardRecurrenceRepository,
      useClass: CardRecurrenceRepositoryImplementation,
    },
    {
      provide: CardCycleRepository,
      useClass: CardCycleRepositoryImplementation,
    },
    {
      provide: ReportRepository,
      useClass: ReportRepositoryImplementation,
    },
    {
      provide: CardInvoiceRepository,
      useClass: CardInvoiceRepositoryImplementation,
    },
    {
      provide: CardInvoiceSettlementRepository,
      useClass: CardInvoiceSettlementRepositoryImplementation,
    },
    {
      provide: SpendableRepository,
      useClass: SpendableRepositoryImplementation,
    },
    {
      provide: ShoppingRepository,
      useClass: ShoppingRepositoryImplementation,
    },
  ],
  exports: [
    NotificationDeliveryRepository,
    PushDispatchRepository,
    PushPreferenceRepository,
    PushSubscriptionRepository,
    FrequentRepository,
    CategorySuggestionRepository,
    DrizzleService,
    UserRepository,
    WorkspaceRepository,
    WorkspaceUserRepository,
    WorkspaceInviteRepository,
    RefreshTokensRepository,
    AuthSessionsRepository,
    TransactionRepository,
    MonthProjectionRepository,
    RecurringTransactionRepository,
    RecurringSuggestionRepository,
    AccountRepository,
    CategoryRepository,
    GoalRepository,
    GoalContributionRepository,
    BudgetRepository,
    CardCycleRepository,
    CardRecurrenceRepository,
    SubscriptionRepository,
    ReportRepository,
    CardInvoiceRepository,
    CardInvoiceSettlementRepository,
    SpendableRepository,
    ShoppingRepository,
  ],
})
export class DatabaseModule {}
