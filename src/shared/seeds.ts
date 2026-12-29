import { utcToLocalDate, type LocalDate } from './calendar';
import {
  APP_PREFERENCES_SINGLETON_ID,
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_DAILY_CHECK_IN_ENABLED,
  DEFAULT_DAILY_CHECK_IN_TIME,
  DEFAULT_GROUPING_MODE,
  DEFAULT_HIDE_WHOLE_DECIMALS,
  DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS,
  DEFAULT_MICRO_LEAKAGE_MODE,
  DEFAULT_MICRO_LEAKAGE_PAISA,
  DEFAULT_PRESET_AMOUNTS_PAISA,
  DEFAULT_SHOW_ALL_TIME_SAVINGS_ON_HOME,
  DEFAULT_THEME,
  DEFAULT_TIMEZONE,
  DEFAULT_TUITION_REMINDER_ENABLED,
  DEFAULT_UPCOMING_BILL_REMINDER_DAYS,
  DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED,
  GENERAL_SUBCATEGORY_NAME,
} from './constants';
import type { AppPreferences, Category, Wallet } from './schema';

export interface SeedContext {
  deviceId: string;
  nowIso?: string;
  idFactory?: () => string;
}

function resolveContext(ctx: SeedContext): {
  deviceId: string;
  nowIso: string;
  nextId: () => string;
} {
  return {
    deviceId: ctx.deviceId,
    nowIso: ctx.nowIso ?? new Date().toISOString(),
    nextId: ctx.idFactory ?? (() => crypto.randomUUID()),
  };
}

function makeEnvelope(id: string, deviceId: string, nowIso: string) {
  return {
    id,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    deviceId,
    syncSeq: 0,
  };
}

/**
 * Pure factory creating default synced AppPreferences matching confirmed decisions.
 * Never auto-inserted on DB open or cloud restore.
 */
export function createDefaultPreferences(ctx: SeedContext): AppPreferences {
  const { deviceId, nowIso } = resolveContext(ctx);
  return {
    ...makeEnvelope(APP_PREFERENCES_SINGLETON_ID, deviceId, nowIso),
    currencySymbol: DEFAULT_CURRENCY_SYMBOL,
    groupingMode: DEFAULT_GROUPING_MODE,
    hideWholeDecimals: DEFAULT_HIDE_WHOLE_DECIMALS,
    timezone: DEFAULT_TIMEZONE,
    presetAmountsPaisa: [...DEFAULT_PRESET_AMOUNTS_PAISA],
    microLeakageThresholdPaisa: DEFAULT_MICRO_LEAKAGE_PAISA,
    microLeakageMode: DEFAULT_MICRO_LEAKAGE_MODE,
    showAllTimeSavingsOnHome: DEFAULT_SHOW_ALL_TIME_SAVINGS_ON_HOME,
    includeDirectRepaymentsInMonthlySavings: DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS,
    dailyCheckInEnabled: DEFAULT_DAILY_CHECK_IN_ENABLED,
    dailyCheckInTime: DEFAULT_DAILY_CHECK_IN_TIME,
    upcomingBillReminderDays: DEFAULT_UPCOMING_BILL_REMINDER_DAYS,
    tuitionReminderEnabled: DEFAULT_TUITION_REMINDER_ENABLED,
    weeklyBackupReminderEnabled: DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED,
    theme: DEFAULT_THEME,
    dismissedReviewMonths: [],
  };
}

interface StarterParentSeed {
  name: string;
  role: Category['role'];
  icon: string;
  color: string;
  subs: ReadonlyArray<{ name: string; icon: string; color: string; pinToHome?: boolean }>;
}

const STARTER_CATEGORY_TREE: readonly StarterParentSeed[] = [
  {
    name: 'General',
    role: 'expense',
    icon: 'wallet',
    color: '#64748b',
    subs: [
      { name: GENERAL_SUBCATEGORY_NAME, icon: 'circle', color: '#64748b' },
      { name: 'Food', icon: 'utensils', color: '#f97316', pinToHome: true },
      { name: 'Transport', icon: 'bus', color: '#3b82f6', pinToHome: true },
      { name: 'Personal Care', icon: 'sparkles', color: '#ec4899' },
      { name: 'Medical', icon: 'heart-pulse', color: '#ef4444' },
      { name: 'Education', icon: 'book-open', color: '#6366f1' },
      { name: 'Entertainment', icon: 'film', color: '#a855f7' },
      { name: 'Fees/Charges', icon: 'receipt', color: '#f59e0b' },
    ],
  },
  {
    name: 'Bills & Utilities',
    role: 'expense',
    icon: 'zap',
    color: '#0ea5e9',
    subs: [
      { name: GENERAL_SUBCATEGORY_NAME, icon: 'circle', color: '#0ea5e9' },
      { name: 'Rent / Mess', icon: 'home', color: '#0284c7' },
      { name: 'Wi-Fi / Internet', icon: 'wifi', color: '#06b6d4' },
      { name: 'Mobile Recharge', icon: 'smartphone', color: '#14b8a6' },
      { name: 'Electricity', icon: 'lightbulb', color: '#eab308' },
      { name: 'Subscriptions', icon: 'repeat', color: '#8b5cf6' },
    ],
  },
  {
    name: 'Income',
    role: 'income',
    icon: 'trending-up',
    color: '#10b981',
    subs: [
      { name: GENERAL_SUBCATEGORY_NAME, icon: 'circle', color: '#10b981' },
      { name: 'Tuition', icon: 'graduation-cap', color: '#059669' },
      { name: 'Salary / Stipend', icon: 'briefcase', color: '#16a34a' },
      { name: 'Bank Profit / Dividend', icon: 'percent', color: '#0d9488' },
      { name: 'Other Income', icon: 'plus-circle', color: '#22c55e' },
    ],
  },
  {
    name: 'Investment & Savings',
    role: 'savings_investment',
    icon: 'piggy-bank',
    color: '#059669',
    subs: [
      { name: GENERAL_SUBCATEGORY_NAME, icon: 'circle', color: '#059669' },
      { name: 'Savings', icon: 'shield', color: '#10b981' },
      { name: 'Mutual Funds', icon: 'bar-chart-3', color: '#0f766e' },
      { name: 'DPS / FDR', icon: 'landmark', color: '#047857' },
    ],
  },
];

/**
 * Pure factory creating starter 2-level Bengali/English-friendly categories.
 * Every parent includes a `"General"` sub-category convention.
 */
export function createStarterCategories(ctx: SeedContext): Category[] {
  const { deviceId, nowIso, nextId } = resolveContext(ctx);
  const categories: Category[] = [];

  STARTER_CATEGORY_TREE.forEach((parentDef, parentIndex) => {
    const parentId = nextId();
    categories.push({
      ...makeEnvelope(parentId, deviceId, nowIso),
      name: parentDef.name,
      parentId: null,
      role: parentDef.role,
      icon: parentDef.icon,
      color: parentDef.color,
      sortOrder: parentIndex,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    });

    parentDef.subs.forEach((subDef, subIndex) => {
      categories.push({
        ...makeEnvelope(nextId(), deviceId, nowIso),
        name: subDef.name,
        parentId,
        role: parentDef.role,
        icon: subDef.icon,
        color: subDef.color,
        sortOrder: subIndex,
        monthlyCapPaisa: null,
        pinToHome: subDef.pinToHome ?? false,
        isArchived: false,
      });
    });
  });

  return categories;
}

/**
 * Ensures a parent category always has a `"General"` sub-category when none exist.
 * Returns a new sub-category record if needed, or `null` when one already exists.
 */
export function ensureGeneralSubCategory(
  parentCategory: Pick<Category, 'id' | 'parentId' | 'role' | 'color'>,
  existingSubCategories: readonly Pick<Category, 'parentId' | 'deletedAt'>[],
  ctx: SeedContext,
): Category | null {
  if (parentCategory.parentId !== null) {
    throw new RangeError('ensureGeneralSubCategory requires a top-level parent category.');
  }
  const hasActiveChild = existingSubCategories.some(
    (sub) => sub.parentId === parentCategory.id && sub.deletedAt === null,
  );
  if (hasActiveChild) {
    return null;
  }
  const { deviceId, nowIso, nextId } = resolveContext(ctx);
  return {
    ...makeEnvelope(nextId(), deviceId, nowIso),
    name: GENERAL_SUBCATEGORY_NAME,
    parentId: parentCategory.id,
    role: parentCategory.role,
    icon: 'circle',
    color: parentCategory.color,
    sortOrder: 0,
    monthlyCapPaisa: null,
    pinToHome: false,
    isArchived: false,
  };
}

export interface StarterWalletsOptions {
  openingEffectiveDate?: LocalDate;
  timezone?: string;
}

/**
 * Pure factory creating starter wallets (zero opening balances; Onboarding
 * overrides amounts and effective dates).
 */
export function createStarterWallets(ctx: SeedContext, options?: StarterWalletsOptions): Wallet[] {
  const { deviceId, nowIso, nextId } = resolveContext(ctx);
  const openingEffectiveDate =
    options?.openingEffectiveDate ?? utcToLocalDate(nowIso, options?.timezone ?? DEFAULT_TIMEZONE);

  return [
    {
      ...makeEnvelope(nextId(), deviceId, nowIso),
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 0,
      openingEffectiveDate,
      isArchived: false,
    },
    {
      ...makeEnvelope(nextId(), deviceId, nowIso),
      name: 'bKash',
      icon: 'smartphone',
      color: '#e11d48',
      sortOrder: 1,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: false,
      openingBalancePaisa: 0,
      openingEffectiveDate,
      isArchived: false,
    },
    {
      ...makeEnvelope(nextId(), deviceId, nowIso),
      name: 'Savings Wallet',
      icon: 'piggy-bank',
      color: '#059669',
      sortOrder: 2,
      isOnBudget: false,
      containerType: 'savings',
      isDefault: false,
      openingBalancePaisa: 0,
      openingEffectiveDate,
      isArchived: false,
    },
  ];
}
