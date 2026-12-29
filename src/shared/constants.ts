export const SCHEMA_VERSION = 1 as const;

export const DEFAULT_TIMEZONE = 'Asia/Dhaka' as const;
export const DEFAULT_CURRENCY_SYMBOL = '৳' as const;
export const DEFAULT_GROUPING_MODE = 'western' as const;
export const DEFAULT_HIDE_WHOLE_DECIMALS = true as const;
export const DEFAULT_PRESET_AMOUNTS_PAISA: readonly number[] = [2000, 3000, 5000, 10000];
export const DEFAULT_MICRO_LEAKAGE_PAISA = 5000 as const;
export const DEFAULT_MICRO_LEAKAGE_MODE = 'want_only' as const;
export const DEFAULT_SHOW_ALL_TIME_SAVINGS_ON_HOME = false as const;
export const DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS = false as const;
export const DEFAULT_DAILY_CHECK_IN_ENABLED = true as const;
export const DEFAULT_DAILY_CHECK_IN_TIME = '22:00' as const;
export const DEFAULT_UPCOMING_BILL_REMINDER_DAYS = 3 as const;
export const DEFAULT_TUITION_REMINDER_ENABLED = true as const;
export const DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED = true as const;
export const DEFAULT_THEME = 'system' as const;
export const DEFAULT_NECESSITY = 'essential' as const;

export const GENERAL_SUBCATEGORY_NAME = 'General' as const;
export const APP_PREFERENCES_SINGLETON_ID = 'default' as const;

/**
 * Topological parent-before-child sync order (matches architecture §2.3).
 * Push and fresh-device pull application MUST iterate tables in this exact order.
 */
export const SYNC_ENTITY_ORDER = [
  'appPreferences',
  'categories',
  'wallets',
  'contacts',
  'tuitionStudents',
  'savingsGoals',
  'monthlyGoals',
  'recurringRules',
  'transactions',
  'transactionSplits',
  'quickTemplates',
  'recurringOccurrences',
  'debtEntries',
  'categoryReallocations',
] as const;

export type SyncEntityName = (typeof SYNC_ENTITY_ORDER)[number];
