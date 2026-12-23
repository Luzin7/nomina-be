import {
  BalanceMovementCause,
  BUDGET_MODE_DEFAULT,
  GoalProgressSource,
  type BudgetMode,
  type WorkspaceCycle,
} from '@constants/enums';
import { DEFAULT_TIMEZONE } from '@constants/timezone';
import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const OPENING_CAUSE_LITERAL = `'${BalanceMovementCause.OPENING}'`;

// --------------------------------------------------------
// INFRAESTRUTURA & AUTH
// --------------------------------------------------------

export const users = pgTable('users', {
  id: text('id')
    .primaryKey()
    .$default(() => crypto.randomUUID()),
  email: text('email').notNull().unique('users_email_key'),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  avatarUrl: text('avatar_url'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', {
    withTimezone: true,
    mode: 'date',
  }).$onUpdate(() => new Date()),
});

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      mode: 'date',
    })
      .defaultNow()
      .notNull(),
    lastUsedAt: timestamp('last_used_at', {
      withTimezone: true,
      mode: 'date',
    })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp('expires_at', {
      withTimezone: true,
      mode: 'date',
    }).notNull(),
    revokedAt: timestamp('revoked_at', {
      withTimezone: true,
      mode: 'date',
    }),
  },
  (table) => [index('idx_auth_sessions_user_id').on(table.userId)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    tokenHash: text('token_hash').notNull().unique(),
    sessionId: text('session_id')
      .notNull()
      .references(() => authSessions.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', {
      withTimezone: true,
      mode: 'date',
    }).notNull(),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      mode: 'date',
    })
      .defaultNow()
      .notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [index('idx_refresh_tokens_session_id').on(table.sessionId)],
);

// --------------------------------------------------------
// WORKSPACE & COLABORAÇÃO
// --------------------------------------------------------

export const workspaces = pgTable(
  'workspaces',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    name: text('name').notNull(),
    currency: text('currency').default('BRL').notNull(),
    timezone: text('time_zone').default(DEFAULT_TIMEZONE).notNull(),
    cycle: text('cycle').$type<WorkspaceCycle>().default('monthly').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    lastBillDetectionAt: timestamp('last_bill_detection_at', {
      withTimezone: true,
      mode: 'date',
    }),
  },
  (table) => [
    check(
      'chk_workspaces_cycle',
      sql`${table.cycle} IN ('monthly', 'half_month', 'weekly')`,
    ),
  ],
);

export const workspaceUsers = pgTable(
  'workspace_users',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    timezone: text('time_zone').notNull().default(DEFAULT_TIMEZONE),
    isDefault: boolean('is_default').default(false).notNull(),
    role: text('role').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('workspace_users_workspace_id_user_id_key').on(
      table.workspaceId,
      table.userId,
    ),
    index('idx_wu_user_default').on(table.userId, table.isDefault),
    uniqueIndex('ux_wu_user_default_true')
      .on(table.userId)
      .where(sql`${table.isDefault} = true`),
  ],
);

export const workspaceInvites = pgTable(
  'workspace_invites',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    code: text('code').notNull().unique('workspace_invites_code_key'),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    role: text('role').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    expiresAt: timestamp('expires_at', {
      withTimezone: true,
      mode: 'date',
    }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    usedBy: text('used_by'),
  },
  (table) => [
    index('workspace_invites_code_idx').on(table.code),
    index('workspace_invites_workspace_id_expires_at_idx').on(
      table.workspaceId,
      table.expiresAt,
    ),
  ],
);

// --------------------------------------------------------
// FINANCEIRO CORE
// --------------------------------------------------------

export const accounts = pgTable(
  'accounts',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    balance: bigint('balance', { mode: 'number' }).default(0).notNull(),
    timezone: text('time_zone').notNull().default(DEFAULT_TIMEZONE),
    closingDaysBeforeDue: integer('closing_days_before_due')
      .default(7)
      .notNull(),
    dueDay: integer('due_day'),
    creditLimit: bigint('credit_limit', { mode: 'number' }),
    autoPayEnabled: boolean('auto_pay_enabled').default(false).notNull(),
    autoPayConfirmedAt: timestamp('auto_pay_confirmed_at', {
      withTimezone: true,
    }),
    autoPayEnabledAt: timestamp('auto_pay_enabled_at', {
      withTimezone: true,
    }),
    autoPaySourceAccountId: text('auto_pay_source_account_id').references(
      (): AnyPgColumn => accounts.id,
      { onDelete: 'set null' },
    ),
  },
  (table) => [
    index('idx_account_ws').on(table.workspaceId),
    index('idx_account_type').on(table.type),
    index('idx_account_closing_due').on(
      table.closingDaysBeforeDue,
      table.dueDay,
    ),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id').references(() => workspaces.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    isSystemCategory: boolean('is_system_category').default(false).notNull(),
    isHidden: boolean('is_hidden').default(false).notNull(),
    parentId: text('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
  },
  (table) => [
    uniqueIndex('unq_cat_ws_name_type_parent')
      .on(table.workspaceId, table.name, table.type, table.parentId)
      .where(sql`${table.workspaceId} IS NOT NULL`),
    uniqueIndex('unq_cat_sys_name_type_parent')
      .on(table.name, table.type, table.parentId)
      .where(
        sql`${table.workspaceId} IS NULL AND ${table.isSystemCategory} = true`,
      ),
    index('categories_workspace_id_type_idx').on(table.workspaceId, table.type),
    index('categories_parent_id_idx').on(table.parentId),
    index('categories_is_system_category_idx').on(table.isSystemCategory),
  ],
);

export const recurringTransactions = pgTable(
  'recurring_transactions',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    destinationAccountId: text('destination_account_id').references(
      () => accounts.id,
      { onDelete: 'set null' },
    ),
    categoryId: text('category_id').references(() => categories.id),
    type: text('type').notNull(),

    title: text('title').notNull(),
    description: text('description'),
    amount: bigint('amount', { mode: 'number' }).notNull(),

    frequency: text('frequency').notNull(),
    interval: integer('interval').default(1).notNull(),
    installmentCount: integer('installment_count'),

    startDate: timestamp('start_date', {
      withTimezone: true,
      mode: 'date',
    }).notNull(),
    endDate: timestamp('end_date', { withTimezone: true, mode: 'date' }),

    lastGenerated: timestamp('last_generated', {
      withTimezone: true,
      mode: 'date',
    }),
    active: boolean('active').default(true).notNull(),
  },
  (table) => [
    index('idx_recurring_active_start').on(table.active, table.startDate),
    index('idx_recurring_workspace_active').on(table.workspaceId, table.active),
    index('idx_recurring_last_generated').on(table.lastGenerated),
  ],
);

export const transactions = pgTable(
  'transactions',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .references(() => categories.id, {
        onDelete: 'restrict',
        onUpdate: 'cascade',
      })
      .notNull(),
    title: text('title').notNull(),
    description: text('description'),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    date: timestamp('date', { withTimezone: true, mode: 'date' }).notNull(),
    type: text('type').notNull(),
    status: text('status').notNull(),
    externalId: text('external_id'),
    affectsBalance: boolean('affects_balance').notNull().default(true),
    installmentGroupId: text('installment_group_id'),
    installmentNumber: integer('installment_number'),
    installmentCount: integer('installment_count'),
    recurringId: text('recurring_transaction_id').references(
      () => recurringTransactions.id,
      { onDelete: 'set null' },
    ),
    recurringDetachedAt: timestamp('recurring_detached_at', {
      withTimezone: true,
      mode: 'date',
    }),
    destinationAccountId: text('destination_account_id').references(
      () => accounts.id,
      { onDelete: 'set null' },
    ),
    invoicePeriodMonth: integer('invoice_period_month'),
    invoicePeriodYear: integer('invoice_period_year'),
    createdBy: text('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', {
      withTimezone: true,
      mode: 'date',
    }).$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('ux_transactions_workspace_account_external_id')
      .on(table.workspaceId, table.accountId, table.externalId)
      .where(sql`${table.externalId} IS NOT NULL`),
    index('transactions_workspace_id_status_date_type_idx').on(
      table.workspaceId,
      table.status,
      table.date,
      table.type,
    ),
    index('transactions_account_id_idx').on(table.accountId),
    index('transactions_workspace_id_category_id_type_date_idx').on(
      table.workspaceId,
      table.categoryId,
      table.type,
      table.date,
    ),
    index('idx_trans_destination_account').on(table.destinationAccountId),
    index('idx_trans_installment_group').on(table.installmentGroupId),
    uniqueIndex('ux_transactions_recurring_date').on(
      table.recurringId,
      table.date,
    ),
  ],
);

export const cardInvoiceSettlements = pgTable(
  'card_invoice_settlements',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    cardAccountId: text('card_account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    invoicePeriodMonth: integer('invoice_period_month').notNull(),
    invoicePeriodYear: integer('invoice_period_year').notNull(),
    transactionId: text('transaction_id').references(() => transactions.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('unq_card_invoice_settlement').on(
      table.cardAccountId,
      table.invoicePeriodMonth,
      table.invoicePeriodYear,
    ),
    index('idx_card_invoice_settlement_ws').on(table.workspaceId),
  ],
);

export const recurringSuggestions = pgTable(
  'recurring_suggestions',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    suggestedTitle: text('suggested_title').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    dayOfMonth: integer('day_of_month').notNull(),
    status: text('status').notNull(),
    recurringId: text('recurring_id').references(
      () => recurringTransactions.id,
      { onDelete: 'set null' },
    ),
    shownAt: timestamp('shown_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', {
      withTimezone: true,
      mode: 'date',
    }).$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_recurring_suggestion_ws_status').on(
      table.workspaceId,
      table.status,
    ),
    index('idx_recurring_suggestion_ws_category').on(
      table.workspaceId,
      table.categoryId,
    ),
  ],
);

export const recurringSuggestionTransactions = pgTable(
  'recurring_suggestion_transactions',
  {
    suggestionId: text('suggestion_id')
      .notNull()
      .references(() => recurringSuggestions.id, { onDelete: 'cascade' }),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('unq_recurring_suggestion_transaction').on(table.transactionId),
    index('idx_recurring_suggestion_transaction_suggestion').on(
      table.suggestionId,
    ),
  ],
);

export const budgets = pgTable(
  'budgets',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    effectiveFrom: timestamp('effective_from', {
      withTimezone: true,
      mode: 'date',
    }).notNull(),
    monthlyIncome: bigint('monthly_income', { mode: 'number' }),
    mode: text('mode')
      .$type<BudgetMode>()
      .notNull()
      .default(BUDGET_MODE_DEFAULT),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('unq_budget_ws_effective_from').on(
      table.workspaceId,
      table.effectiveFrom,
    ),
    index('idx_budget_ws').on(table.workspaceId),
  ],
);

export const budgetAllocations = pgTable(
  'budget_allocations',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    budgetId: text('budget_id')
      .notNull()
      .references(() => budgets.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    groupName: text('group_name').notNull(),
    groupOrder: integer('group_order').notNull(),
    categoryOrder: integer('category_order').notNull(),
    percentageOfIncome: integer('percentage_of_income'),
    targetCents: bigint('target_cents', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('unq_budget_allocation_budget_category').on(
      table.budgetId,
      table.categoryId,
    ),
    index('idx_budget_allocation_budget').on(table.budgetId),
    index('idx_budget_allocation_category').on(table.categoryId),
  ],
);

export const budgetParameters = pgTable(
  'budget_parameters',
  {
    key: text('key').notNull(),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    valueCents: bigint('value_cents', { mode: 'number' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.key, table.effectiveFrom] })],
);

export const budgetIncomeBrackets = pgTable(
  'budget_income_brackets',
  {
    version: integer('version').notNull(),
    position: integer('position').notNull(),
    maxMinimumWages: numeric('max_minimum_wages', {
      precision: 6,
      scale: 2,
    }),
    essentialsBp: integer('essentials_bp').notNull(),
    lifestyleBp: integer('lifestyle_bp').notNull(),
    savingsBp: integer('savings_bp').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.version, table.position] }),
    check(
      'chk_budget_income_bracket_bp_total',
      sql`${table.essentialsBp} + ${table.lifestyleBp} + ${table.savingsBp} = 10000`,
    ),
  ],
);

export const budgetCategoryGroups = pgTable(
  'budget_category_groups',
  {
    categoryName: text('category_name').primaryKey(),
    budgetGroup: text('budget_group').notNull(),
  },
  (table) => [
    check(
      'chk_budget_category_group_value',
      sql`${table.budgetGroup} IN ('essentials', 'lifestyle', 'savings')`,
    ),
  ],
);

export const budgetSuggestionDecisions = pgTable(
  'budget_suggestion_decisions',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    decision: text('decision').notNull(),
    incomeCents: bigint('income_cents', { mode: 'number' }),
    bracketVersion: integer('bracket_version'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('unq_budget_suggestion_decision_ws_kind_month').on(
      table.workspaceId,
      table.kind,
      table.month,
    ),
    check(
      'chk_budget_suggestion_decision_kind',
      sql`${table.kind} IN ('income', 'split', 'reset')`,
    ),
    check(
      'chk_budget_suggestion_decision_value',
      sql`${table.decision} IN ('accepted', 'rejected')`,
    ),
  ],
);

export const balanceMovements = pgTable(
  'balance_movements',
  {
    seq: bigint('seq', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    workspaceId: text('workspace_id').notNull(),
    accountId: text('account_id').notNull(),
    transactionId: text('transaction_id'),
    cause: text('cause').$type<BalanceMovementCause>().notNull(),
    delta: bigint('delta', { mode: 'number' }).notNull(),
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_balance_movements_account_seq').on(table.accountId, table.seq),
    index('balance_movements_transaction_id_account_id_idx').on(
      table.transactionId,
      table.accountId,
    ),
    uniqueIndex('ux_balance_movements_opening')
      .on(table.accountId)
      .where(sql`${table.cause} = ${sql.raw(OPENING_CAUSE_LITERAL)}`),
  ],
);

export const balanceAdjustments = pgTable(
  'balance_adjustments',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    actorId: text('actor_id').notNull(),
    expectedBalanceCents: bigint('expected_balance_cents', {
      mode: 'number',
    }).notNull(),
    targetBalanceCents: bigint('target_balance_cents', {
      mode: 'number',
    }).notNull(),
    deltaCents: bigint('delta_cents', { mode: 'number' }).notNull(),
    movementSeq: bigint('movement_seq', { mode: 'number' })
      .notNull()
      .references(() => balanceMovements.seq),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_balance_adjustments_account_created').on(
      table.accountId,
      table.createdAt.desc(),
    ),
    index('idx_balance_adjustments_movement_seq').on(table.movementSeq),
  ],
);

// --------------------------------------------------------
// OBJETIVOS
// --------------------------------------------------------

export const goals = pgTable(
  'goals',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetCents: bigint('target_cents', { mode: 'number' })
      .default(0)
      .notNull(),
    currentCents: bigint('current_cents', { mode: 'number' })
      .default(0)
      .notNull(),
    monthlyAporteCents: bigint('monthly_aporte_cents', { mode: 'number' })
      .default(0)
      .notNull(),
    linkedAccountId: text('linked_account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    categoryId: text('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    progressSource: text('progress_source')
      .$type<GoalProgressSource>()
      .default(GoalProgressSource.MANUAL)
      .notNull(),
    isEmergency: boolean('is_emergency').default(false).notNull(),
    isSystem: boolean('is_system').default(false).notNull(),
    dismissedAt: timestamp('dismissed_at', {
      withTimezone: true,
      mode: 'date',
    }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('unq_goal_ws_emergency')
      .on(table.workspaceId)
      .where(sql`${table.isEmergency}`),
    index('idx_goal_ws').on(table.workspaceId),
    uniqueIndex('unq_goal_account_source')
      .on(table.linkedAccountId)
      .where(sql`${table.progressSource} = 'account'`),
    check(
      'chk_goal_progress_source_valid',
      sql`${table.progressSource} IN ('manual', 'account')`,
    ),
    check(
      'chk_goal_account_source_requires_link',
      sql`${table.progressSource} = 'manual' OR ${table.linkedAccountId} IS NOT NULL`,
    ),
    check('chk_goal_target_cents_non_negative', sql`${table.targetCents} >= 0`),
    check(
      'chk_goal_current_cents_non_negative',
      sql`${table.currentCents} >= 0`,
    ),
    check(
      'chk_goal_monthly_aporte_cents_non_negative',
      sql`${table.monthlyAporteCents} >= 0`,
    ),
  ],
);

export const goalContributions = pgTable(
  'goal_contributions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'cascade' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    sourceAccountId: text('source_account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    contributedAt: timestamp('contributed_at', {
      withTimezone: true,
      mode: 'date',
    })
      .defaultNow()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_goal_contribution_ws_goal_contributed_at').on(
      table.workspaceId,
      table.goalId,
      table.contributedAt.desc(),
    ),
    check(
      'chk_goal_contribution_amount_cents_positive',
      sql`${table.amountCents} > 0`,
    ),
  ],
);

// --------------------------------------------------------
// FATURAMENTO (SAAS)
// --------------------------------------------------------

export const subscriptions = pgTable('subscriptions', {
  id: text('id')
    .primaryKey()
    .$default(() => crypto.randomUUID()),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),
  planId: text('planId').notNull(),
  status: text('status').notNull(),
  currentPeriodEnd: timestamp('current_period_end', {
    withTimezone: true,
    mode: 'date',
  }).notNull(),
});

export const cardCyclePeriods = pgTable(
  'card_cycle_periods',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    dueDate: text('due_date').notNull(),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    dueDay: integer('due_day').notNull(),
    closingDaysBeforeDue: integer('closing_days_before_due').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('unq_card_cycle_period_account_due').on(
      table.accountId,
      table.dueDate,
    ),
    index('idx_card_cycle_period_ws_account').on(
      table.workspaceId,
      table.accountId,
    ),
  ],
);

export const cardCycleBudgets = pgTable(
  'card_cycle_budgets',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    effectiveFrom: text('effective_from').notNull(),
    limitCents: bigint('limit_cents', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('unq_card_cycle_budget_account_effective').on(
      table.accountId,
      table.effectiveFrom,
    ),
  ],
);

export const invoicePaymentKeys = pgTable('invoice_payment_keys', {
  keyHash: text('key_hash').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

export const recurringCreationKeys = pgTable('recurring_creation_keys', {
  keyHash: text('key_hash').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

export const batchCreationKeys = pgTable('batch_creation_keys', {
  keyHash: text('key_hash').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

export const transactionCreationKeys = pgTable('transaction_creation_keys', {
  keyHash: text('key_hash').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

export const pushPreferences = pgTable(
  'push_preferences',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').default(true).notNull(),
    weeklyCheckinEnabled: boolean('weekly_checkin_enabled')
      .default(true)
      .notNull(),
    weeklyCheckinDay: smallint('weekly_checkin_day').default(0).notNull(),
    weeklyCheckinHour: smallint('weekly_checkin_hour').default(19).notNull(),
    hiatusRescueEnabled: boolean('hiatus_rescue_enabled')
      .default(true)
      .notNull(),
    timezone: text('timezone').default(DEFAULT_TIMEZONE).notNull(),
    lastEvaluatedAt: timestamp('last_evaluated_at', {
      withTimezone: true,
      mode: 'date',
    }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', {
      withTimezone: true,
      mode: 'date',
    }).$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      'chk_push_pref_checkin_day',
      sql`${table.weeklyCheckinDay} BETWEEN 0 AND 6`,
    ),
    check(
      'chk_push_pref_checkin_hour',
      sql`${table.weeklyCheckinHour} BETWEEN 8 AND 20`,
    ),
    index('idx_push_preferences_enabled_eval').on(
      table.enabled,
      table.lastEvaluatedAt,
    ),
  ],
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', {
      withTimezone: true,
      mode: 'date',
    }).$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('ux_push_subscriptions_endpoint').on(table.endpoint),
    index('idx_push_subscriptions_user').on(table.userId),
  ],
);

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: text('id')
      .primaryKey()
      .$default(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    periodKey: text('period_key').notNull(),
    status: text('status').default('claimed').notNull(),
    sentDevices: integer('sent_devices').default(0).notNull(),
    failedDevices: integer('failed_devices').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    check(
      'chk_notification_delivery_type',
      sql`${table.type} IN ('weekly_checkin', 'hiatus_rescue')`,
    ),
    check(
      'chk_notification_delivery_status',
      sql`${table.status} IN ('claimed', 'sent', 'failed', 'skipped_no_subs')`,
    ),
    uniqueIndex('ux_notification_deliveries_idempotency').on(
      table.userId,
      table.type,
      table.periodKey,
    ),
    index('idx_notification_deliveries_user_created').on(
      table.userId,
      table.createdAt,
    ),
  ],
);

const shoppingColumns = () => ({
  id: text('id')
    .primaryKey()
    .$default(() => crypto.randomUUID()),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

const shoppingMonth = () => text('month_key').notNull();
const shoppingUpdatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date());
const shoppingCreator = () =>
  text('created_by').references(() => users.id, { onDelete: 'set null' });
const shoppingUnit = (column: string) =>
  text(column)
    .$type<'un' | 'kg' | 'g' | 'L' | 'mL' | 'pct' | 'cx' | 'dz'>()
    .notNull();

export const shoppingTrips = pgTable(
  'shopping_trips',
  {
    ...shoppingColumns(),
    monthKey: shoppingMonth(),
    title: text('title').notNull(),
    status: text('status').$type<'OPEN' | 'CLOSED'>().notNull().default('OPEN'),
    createdBy: shoppingCreator(),
    updatedAt: shoppingUpdatedAt(),
  },
  (t) => [
    unique('uq_shopping_trips_month').on(t.workspaceId, t.monthKey),
    check(
      'chk_shopping_trips_month',
      sql`${t.monthKey} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    check('chk_shopping_trips_status', sql`${t.status} in ('OPEN','CLOSED')`),
  ],
);

export const shoppingProducts = pgTable(
  'shopping_products',
  {
    ...shoppingColumns(),
    normalizedName: text('normalized_name').notNull(),
    displayName: text('display_name').notNull(),
    defaultCategoryId: text('default_category_id').references(
      () => categories.id,
      { onDelete: 'set null' },
    ),
    lastUnit: shoppingUnit('last_unit'),
    lastUnitPriceCents: bigint('last_unit_price_cents', { mode: 'number' }),
    lastPurchasedAt: timestamp('last_purchased_at', { withTimezone: true }),
    gtin: text('gtin'),
    updatedAt: shoppingUpdatedAt(),
  },
  (t) => [
    unique('uq_shopping_products_name').on(t.workspaceId, t.normalizedName),
    uniqueIndex('ux_shopping_products_gtin')
      .on(t.workspaceId, t.gtin)
      .where(sql`${t.gtin} IS NOT NULL`),
    check(
      'chk_shopping_products_unit',
      sql`${t.lastUnit} in ('un','kg','g','L','mL','pct','cx','dz')`,
    ),
  ],
);

export const shoppingCheckouts = pgTable(
  'shopping_checkouts',
  {
    ...shoppingColumns(),
    tripId: text('trip_id')
      .notNull()
      .references(() => shoppingTrips.id, { onDelete: 'cascade' }),
    clientCheckoutId: text('client_checkout_id').notNull(),
    payloadHash: text('payload_hash').notNull(),
    transactionId: text('transaction_id')
      .notNull()
      .unique()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    purchasedAt: timestamp('purchased_at', { withTimezone: true }).notNull(),
    itemsSumCents: bigint('items_sum_cents', { mode: 'number' }).notNull(),
    totalPaidCents: bigint('total_paid_cents', { mode: 'number' }).notNull(),
    adjustmentCents: bigint('adjustment_cents', { mode: 'number' }).notNull(),
    createdBy: shoppingCreator(),
  },
  (t) => [
    unique('uq_shopping_checkouts_client').on(
      t.workspaceId,
      t.clientCheckoutId,
    ),
    index('idx_shopping_checkouts_trip').on(t.tripId, t.purchasedAt),
    check(
      'chk_shopping_checkouts_total',
      sql`${t.totalPaidCents} > 0 AND ${t.itemsSumCents} >= 0 AND ${t.adjustmentCents} = ${t.totalPaidCents} - ${t.itemsSumCents}`,
    ),
  ],
);

export const shoppingItems = pgTable(
  'shopping_items',
  {
    ...shoppingColumns(),
    checkoutId: text('checkout_id')
      .notNull()
      .references(() => shoppingCheckouts.id, { onDelete: 'cascade' }),
    productId: text('product_id').references(() => shoppingProducts.id, {
      onDelete: 'set null',
    }),
    nameSnapshot: text('name_snapshot').notNull(),
    categoryIdSnapshot: text('category_id_snapshot')
      .notNull()
      .references(() => categories.id),
    quantityMilli: bigint('quantity_milli', { mode: 'number' }).notNull(),
    unit: shoppingUnit('unit'),
    unitPriceCents: bigint('unit_price_cents', { mode: 'number' }),
    lineTotalCents: bigint('line_total_cents', { mode: 'number' }),
  },
  (t) => [
    index('idx_shopping_items_checkout').on(t.checkoutId),
    index('idx_shopping_items_product').on(t.workspaceId, t.productId),
    check('chk_shopping_items_quantity', sql`${t.quantityMilli} > 0`),
    check(
      'chk_shopping_items_unit',
      sql`${t.unit} in ('un','kg','g','L','mL','pct','cx','dz')`,
    ),
  ],
);

export const shoppingMissingDismissals = pgTable(
  'shopping_missing_dismissals',
  {
    ...shoppingColumns(),
    monthKey: shoppingMonth(),
    productId: text('product_id')
      .notNull()
      .references(() => shoppingProducts.id, { onDelete: 'cascade' }),
  },
  (t) => [
    unique('uq_shopping_missing_product').on(
      t.workspaceId,
      t.monthKey,
      t.productId,
    ),
    check(
      'chk_shopping_dismissals_month',
      sql`${t.monthKey} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
  ],
);
