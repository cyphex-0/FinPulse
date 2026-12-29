import { z } from 'zod';
import { isValidLocalDate, isValidMonthKey, isValidTimeZone } from './calendar';
import { SCHEMA_VERSION } from './constants';
import { isSafePaisa, sumPaisa } from './money';

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Normalizes event tags: trims, strips leading `#`, lowercases, drops empties,
 * and deduplicates while preserving first-seen order.
 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of tags) {
    const cleaned = raw.trim().replace(/^#+/, '').toLowerCase();
    if (cleaned.length === 0 || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    normalized.push(cleaned);
  }
  return normalized;
}

export const entityIdSchema = z.string().min(1).max(64);
export const isoUtcSchema = z
  .string()
  .refine((v) => ISO_UTC_RE.test(v) && !Number.isNaN(Date.parse(v)), {
    error: 'Expected a valid ISO-8601 UTC timestamp ending in Z.',
  });
export const localDateSchema = z.string().refine(isValidLocalDate, {
  error: 'Expected a valid YYYY-MM-DD local calendar date.',
});
export const monthKeySchema = z.string().refine(isValidMonthKey, {
  error: 'Expected a valid YYYY-MM month key.',
});
export const hhmmSchema = z.string().regex(HHMM_RE, 'Expected HH:MM in 24-hour format.');
export const timeZoneSchema = z.string().refine(isValidTimeZone, {
  error: 'Expected a valid IANA timezone identifier.',
});

export const safePaisaSchema = z.number().refine(isSafePaisa, {
  error: 'Expected a safe integer amount in paisa (no floats, NaN, or Infinity).',
});
export const nonNegativePaisaSchema = safePaisaSchema.refine((v) => v >= 0, {
  error: 'Expected a non-negative integer amount in paisa.',
});
export const positivePaisaSchema = safePaisaSchema.refine((v) => v > 0, {
  error: 'Expected a positive integer amount in paisa.',
});
export const nonZeroPaisaSchema = safePaisaSchema.refine((v) => v !== 0, {
  error: 'Expected a non-zero signed integer amount in paisa.',
});

export const tagsSchema = z.array(z.string().max(64)).max(50).transform(normalizeTags);

export const groupingModeSchema = z.enum(['western', 'lakh_crore']);
export const microLeakageModeSchema = z.enum(['want_only', 'all']);
export const themePreferenceSchema = z.enum(['system', 'light', 'dark']);
export const categoryRoleSchema = z.enum(['expense', 'income', 'savings_investment']);
export const containerTypeSchema = z.enum(['spending', 'savings', 'investment']);
export const contactDirectionSchema = z.enum(['receivable', 'payable']);
export const neutralizationModeSchema = z.enum(['none', 'full', 'partial', 'fresh_start']);
export const recurringFrequencySchema = z.enum(['weekly', 'monthly', 'quarterly', 'yearly']);
export const recurringModeSchema = z.enum(['reserve_manual', 'auto_deduct']);
export const recurringStatusSchema = z.enum(['pending', 'paid', 'skipped']);
export const necessitySchema = z.enum(['essential', 'want']);
export const debtEventTypeSchema = z.enum(['new_with_wallet', 'old_existing_due', 'repayment']);

/**
 * Locked transaction kind contract (see Phase 1 handover in progress.md):
 * - `expense` / `income`: positive amount, subCategoryId required unless split.
 * - `transfer`: positive amount, distinct targetWalletId, subCategoryId null.
 * - `balance_adjustment`: signed non-zero delta, subCategoryId null.
 * - `debt_movement`: signed non-zero wallet delta linked to a DebtEntry via
 *   `sourceDebtEntryId` (cashflow-isolated from Income/Expense/Limits).
 */
export const TRANSACTION_KINDS = [
  'expense',
  'income',
  'transfer',
  'balance_adjustment',
  'debt_movement',
] as const;
export const transactionKindSchema = z.enum(TRANSACTION_KINDS);
export type TransactionKind = z.infer<typeof transactionKindSchema>;

export const syncEnvelopeSchema = z.object({
  id: entityIdSchema,
  createdAt: isoUtcSchema,
  updatedAt: isoUtcSchema,
  deletedAt: isoUtcSchema.nullable(),
  deviceId: entityIdSchema,
  syncSeq: z.number().int().nonnegative(),
});
export type SyncEnvelope = z.infer<typeof syncEnvelopeSchema>;

// 1. App Preferences (singleton synced record)
export const appPreferencesSchema = syncEnvelopeSchema.extend({
  currencySymbol: z.string().min(1).max(8),
  groupingMode: groupingModeSchema,
  hideWholeDecimals: z.boolean(),
  timezone: timeZoneSchema,
  presetAmountsPaisa: z.array(nonNegativePaisaSchema).max(12),
  microLeakageThresholdPaisa: nonNegativePaisaSchema,
  microLeakageMode: microLeakageModeSchema,
  showAllTimeSavingsOnHome: z.boolean(),
  includeDirectRepaymentsInMonthlySavings: z.boolean(),
  dailyCheckInEnabled: z.boolean(),
  dailyCheckInTime: hhmmSchema,
  upcomingBillReminderDays: z.number().int().min(0).max(30),
  tuitionReminderEnabled: z.boolean(),
  weeklyBackupReminderEnabled: z.boolean(),
  theme: themePreferenceSchema,
  dismissedReviewMonths: z.array(monthKeySchema),
});
export type AppPreferences = z.infer<typeof appPreferencesSchema>;

// 2. Categories (2-level max depth)
export const categorySchema = syncEnvelopeSchema.extend({
  name: z.string().min(1).max(100),
  parentId: entityIdSchema.nullable(),
  role: categoryRoleSchema,
  icon: z.string().min(1).max(32),
  color: z.string().min(1).max(32),
  sortOrder: z.number().int(),
  monthlyCapPaisa: nonNegativePaisaSchema.nullable(),
  pinToHome: z.boolean(),
  isArchived: z.boolean(),
});
export type Category = z.infer<typeof categorySchema>;

// 3. Wallets
export const walletSchema = syncEnvelopeSchema.extend({
  name: z.string().min(1).max(100),
  icon: z.string().min(1).max(32),
  color: z.string().min(1).max(32),
  sortOrder: z.number().int(),
  isOnBudget: z.boolean(),
  containerType: containerTypeSchema,
  isDefault: z.boolean(),
  openingBalancePaisa: safePaisaSchema,
  openingEffectiveDate: localDateSchema,
  isArchived: z.boolean(),
});
export type Wallet = z.infer<typeof walletSchema>;

// 4. Contacts (Receivables & Payables)
export const contactSchema = syncEnvelopeSchema.extend({
  name: z.string().min(1).max(120),
  direction: contactDirectionSchema,
  dueDate: localDateSchema.nullable(),
  note: z.string().max(1000).nullable(),
  isArchived: z.boolean(),
});
export type Contact = z.infer<typeof contactSchema>;

// 5. Tuition Students
export const tuitionStudentSchema = syncEnvelopeSchema.extend({
  name: z.string().min(1).max(120),
  monthlyFeePaisa: positivePaisaSchema,
  expectedSalaryDay: z.number().int().min(1).max(31),
  defaultWalletId: entityIdSchema.nullable(),
  isArchived: z.boolean(),
  archivedFromMonth: monthKeySchema.nullable(),
  note: z.string().max(1000).nullable(),
});
export type TuitionStudent = z.infer<typeof tuitionStudentSchema>;

// 6. Savings Goals (Sinking Funds)
export const savingsGoalSchema = syncEnvelopeSchema.extend({
  name: z.string().min(1).max(120),
  targetAmountPaisa: positivePaisaSchema,
  allocatedAmountPaisa: nonNegativePaisaSchema,
  targetDate: localDateSchema.nullable(),
  icon: z.string().min(1).max(32),
  color: z.string().min(1).max(32),
  sortOrder: z.number().int(),
  isArchived: z.boolean(),
});
export type SavingsGoal = z.infer<typeof savingsGoalSchema>;

// 7. Monthly Goals (unique monthKey)
export const monthlyGoalSchema = syncEnvelopeSchema.extend({
  monthKey: monthKeySchema,
  baseSpendingLimitPaisa: nonNegativePaisaSchema.nullable(),
  savingsTargetPaisa: nonNegativePaisaSchema.nullable(),
  neutralizationMode: neutralizationModeSchema,
  manualPartialNeutralizePaisa: nonNegativePaisaSchema.nullable(),
  reviewCompletedAt: isoUtcSchema.nullable(),
});
export type MonthlyGoal = z.infer<typeof monthlyGoalSchema>;

// 8. Recurring Rules
export const recurringRuleSchema = syncEnvelopeSchema.extend({
  title: z.string().min(1).max(120),
  amountPaisa: positivePaisaSchema,
  subCategoryId: entityIdSchema,
  defaultWalletId: entityIdSchema,
  frequency: recurringFrequencySchema,
  dueDay: z.number().int().min(1).max(31),
  anchorDate: localDateSchema,
  mode: recurringModeSchema,
  isPaused: z.boolean(),
  necessity: necessitySchema,
  tags: tagsSchema,
  note: z.string().max(1000).nullable(),
});
export type RecurringRule = z.infer<typeof recurringRuleSchema>;

// 9. Transactions
export const transactionSchema = syncEnvelopeSchema
  .extend({
    kind: transactionKindSchema,
    date: localDateSchema,
    occurredAt: isoUtcSchema,
    totalAmountPaisa: safePaisaSchema,
    walletId: entityIdSchema,
    targetWalletId: entityIdSchema.nullable(),
    linkedParentTransactionId: entityIdSchema.nullable(),
    subCategoryId: entityIdSchema.nullable(),
    isSplit: z.boolean(),
    necessity: necessitySchema,
    tags: tagsSchema,
    note: z.string().max(2000).nullable(),
    tuitionStudentId: entityIdSchema.nullable(),
    recurringRuleId: entityIdSchema.nullable(),
    recurringCycleKey: z.string().min(1).max(32).nullable(),
    sourceDebtEntryId: entityIdSchema.nullable(),
  })
  .superRefine((tx, ctx) => {
    const hasRuleId = tx.recurringRuleId !== null;
    const hasCycleKey = tx.recurringCycleKey !== null;
    if (hasRuleId !== hasCycleKey) {
      ctx.addIssue({
        code: 'custom',
        message: 'recurringRuleId and recurringCycleKey must both be set or both be null.',
        path: ['recurringCycleKey'],
      });
    }

    if (tx.kind === 'expense' || tx.kind === 'income') {
      if (tx.totalAmountPaisa <= 0) {
        ctx.addIssue({
          code: 'custom',
          message: `${tx.kind} totalAmountPaisa must be greater than 0.`,
          path: ['totalAmountPaisa'],
        });
      }
      if (tx.targetWalletId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: `${tx.kind} must not specify targetWalletId.`,
          path: ['targetWalletId'],
        });
      }
      if (tx.sourceDebtEntryId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: `${tx.kind} must not specify sourceDebtEntryId (use debt_movement).`,
          path: ['sourceDebtEntryId'],
        });
      }
      if (tx.isSplit && tx.subCategoryId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Split transaction header must have subCategoryId set to null.',
          path: ['subCategoryId'],
        });
      }
      if (!tx.isSplit && tx.subCategoryId === null) {
        ctx.addIssue({
          code: 'custom',
          message: `Non-split ${tx.kind} requires a subCategoryId.`,
          path: ['subCategoryId'],
        });
      }
      if (tx.kind === 'expense' && tx.tuitionStudentId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Expense transactions cannot link to a tuitionStudentId.',
          path: ['tuitionStudentId'],
        });
      }
      if (tx.kind === 'income' && tx.linkedParentTransactionId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Income transactions cannot have linkedParentTransactionId.',
          path: ['linkedParentTransactionId'],
        });
      }
      if (tx.kind === 'income' && hasRuleId) {
        ctx.addIssue({
          code: 'custom',
          message: 'Income transactions cannot link to a recurringRuleId.',
          path: ['recurringRuleId'],
        });
      }
      return;
    }

    if (tx.isSplit) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} transactions cannot be split.`,
        path: ['isSplit'],
      });
    }
    if (tx.subCategoryId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} transactions must have subCategoryId set to null.`,
        path: ['subCategoryId'],
      });
    }
    if (tx.linkedParentTransactionId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} transactions must not set linkedParentTransactionId.`,
        path: ['linkedParentTransactionId'],
      });
    }
    if (tx.tuitionStudentId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} transactions must not set tuitionStudentId.`,
        path: ['tuitionStudentId'],
      });
    }
    if (hasRuleId || hasCycleKey) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} transactions must not set recurring metadata.`,
        path: ['recurringRuleId'],
      });
    }

    if (tx.kind === 'transfer') {
      if (tx.totalAmountPaisa <= 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Transfer totalAmountPaisa must be greater than 0.',
          path: ['totalAmountPaisa'],
        });
      }
      if (tx.targetWalletId === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Transfer requires targetWalletId.',
          path: ['targetWalletId'],
        });
      } else if (tx.targetWalletId === tx.walletId) {
        ctx.addIssue({
          code: 'custom',
          message: 'Transfer source and target wallets must differ.',
          path: ['targetWalletId'],
        });
      }
      if (tx.sourceDebtEntryId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Transfer must not set sourceDebtEntryId.',
          path: ['sourceDebtEntryId'],
        });
      }
      return;
    }

    if (tx.targetWalletId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} must not set targetWalletId.`,
        path: ['targetWalletId'],
      });
    }
    if (tx.totalAmountPaisa === 0) {
      ctx.addIssue({
        code: 'custom',
        message: `${tx.kind} totalAmountPaisa must be non-zero.`,
        path: ['totalAmountPaisa'],
      });
    }

    if (tx.kind === 'balance_adjustment' && tx.sourceDebtEntryId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'balance_adjustment must not set sourceDebtEntryId.',
        path: ['sourceDebtEntryId'],
      });
    }
    if (tx.kind === 'debt_movement' && tx.sourceDebtEntryId === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'debt_movement requires sourceDebtEntryId.',
        path: ['sourceDebtEntryId'],
      });
    }
  });
export type Transaction = z.infer<typeof transactionSchema>;

// 10. Transaction Splits
export const transactionSplitSchema = syncEnvelopeSchema.extend({
  transactionId: entityIdSchema,
  subCategoryId: entityIdSchema,
  amountPaisa: positivePaisaSchema,
  necessity: necessitySchema,
  tags: tagsSchema,
  note: z.string().max(1000).nullable(),
});
export type TransactionSplit = z.infer<typeof transactionSplitSchema>;

// 11. Quick Templates
export const quickTemplateSchema = syncEnvelopeSchema.extend({
  title: z.string().min(1).max(100),
  kind: z.enum(['expense', 'income']),
  amountPaisa: positivePaisaSchema,
  subCategoryId: entityIdSchema,
  walletId: entityIdSchema,
  necessity: necessitySchema,
  tags: tagsSchema,
  note: z.string().max(1000).nullable(),
  sortOrder: z.number().int(),
});
export type QuickTemplate = z.infer<typeof quickTemplateSchema>;

// 12. Recurring Occurrences (unique (ruleId, cycleKey))
export const recurringOccurrenceSchema = syncEnvelopeSchema.extend({
  ruleId: entityIdSchema,
  cycleKey: z.string().min(1).max(32),
  scheduledDate: localDateSchema,
  status: recurringStatusSchema,
  actualAmountPaisa: nonNegativePaisaSchema.nullable(),
  linkedTransactionId: entityIdSchema.nullable(),
});
export type RecurringOccurrence = z.infer<typeof recurringOccurrenceSchema>;

// 13. Debt Entries
export const debtEntrySchema = syncEnvelopeSchema
  .extend({
    contactId: entityIdSchema,
    eventType: debtEventTypeSchema,
    amountPaisa: positivePaisaSchema,
    date: localDateSchema,
    walletId: entityIdSchema.nullable(),
    linkedTransactionId: entityIdSchema.nullable(),
    countsTowardMonthlySavings: z.boolean().nullable(),
    note: z.string().max(1000).nullable(),
  })
  .superRefine((entry, ctx) => {
    if (entry.eventType === 'old_existing_due') {
      if (entry.walletId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'old_existing_due must not specify walletId.',
          path: ['walletId'],
        });
      }
      if (entry.linkedTransactionId !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'old_existing_due must not link to a wallet transaction.',
          path: ['linkedTransactionId'],
        });
      }
    } else if (entry.walletId === null) {
      ctx.addIssue({
        code: 'custom',
        message: `${entry.eventType} requires walletId.`,
        path: ['walletId'],
      });
    }
  });
export type DebtEntry = z.infer<typeof debtEntrySchema>;

// 14. Category Reallocations (single-month scoped)
export const categoryReallocationSchema = syncEnvelopeSchema
  .extend({
    monthKey: monthKeySchema,
    fromSubCategoryId: entityIdSchema,
    toSubCategoryId: entityIdSchema,
    amountPaisa: positivePaisaSchema,
    note: z.string().max(500).nullable(),
  })
  .superRefine((realloc, ctx) => {
    if (realloc.fromSubCategoryId === realloc.toSubCategoryId) {
      ctx.addIssue({
        code: 'custom',
        message: 'Cannot reallocate budget from a sub-category to itself.',
        path: ['toSubCategoryId'],
      });
    }
  });
export type CategoryReallocation = z.infer<typeof categoryReallocationSchema>;

/**
 * Versioned full snapshot payload schema (reusable for Phase 11 JSON backups).
 */
export const syncedSnapshotV1Schema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  appPreferences: z.array(appPreferencesSchema),
  categories: z.array(categorySchema),
  wallets: z.array(walletSchema),
  contacts: z.array(contactSchema),
  tuitionStudents: z.array(tuitionStudentSchema),
  savingsGoals: z.array(savingsGoalSchema),
  monthlyGoals: z.array(monthlyGoalSchema),
  recurringRules: z.array(recurringRuleSchema),
  transactions: z.array(transactionSchema),
  transactionSplits: z.array(transactionSplitSchema),
  quickTemplates: z.array(quickTemplateSchema),
  recurringOccurrences: z.array(recurringOccurrenceSchema),
  debtEntries: z.array(debtEntrySchema),
  categoryReallocations: z.array(categoryReallocationSchema),
});
export type SyncedSnapshotV1 = z.infer<typeof syncedSnapshotV1Schema>;

export interface InvariantCheckResult {
  ok: boolean;
  error?: string;
}

/**
 * Validates the hard split-receipt invariant:
 * - When `isSplit === true`, at least 2 active splits exist, every split belongs to
 *   `transaction.id`, and `sum(amountPaisa) === transaction.totalAmountPaisa`.
 * - When `isSplit === false`, zero active splits may be attached.
 */
export function validateSplitGroup(
  transaction: Transaction,
  splits: readonly TransactionSplit[],
): InvariantCheckResult {
  const activeSplits = splits.filter((s) => s.deletedAt === null);
  if (!transaction.isSplit) {
    if (activeSplits.length > 0) {
      return { ok: false, error: 'Non-split transaction must not have active split lines.' };
    }
    return { ok: true };
  }
  if (activeSplits.length < 2) {
    return { ok: false, error: 'Split transaction requires at least 2 split lines.' };
  }
  for (const split of activeSplits) {
    if (split.transactionId !== transaction.id) {
      return { ok: false, error: 'All split lines must match the parent transaction ID.' };
    }
    if (split.amountPaisa <= 0) {
      return { ok: false, error: 'Split line amountPaisa must be positive.' };
    }
  }
  let total: number;
  try {
    total = sumPaisa(activeSplits.map((s) => s.amountPaisa));
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Split amounts overflow safe integer range.',
    };
  }
  if (total !== transaction.totalAmountPaisa) {
    return {
      ok: false,
      error: `Split sum (${String(total)}) does not equal transaction total (${String(transaction.totalAmountPaisa)}).`,
    };
  }
  return { ok: true };
}

/**
 * Enforces maximum category hierarchy depth = 2 (Parent -> Sub-Category).
 */
export function validateCategoryDepth(
  parentId: string | null,
  existingById: ReadonlyMap<string, Pick<Category, 'id' | 'parentId'>>,
): InvariantCheckResult {
  if (parentId === null) {
    return { ok: true };
  }
  const parent = existingById.get(parentId);
  if (!parent) {
    return { ok: false, error: `Parent category "${parentId}" does not exist.` };
  }
  if (parent.parentId !== null) {
    return { ok: false, error: 'Categories cannot exceed 2 levels (parent -> sub-category).' };
  }
  return { ok: true };
}

/**
 * Device-local key-value entry stored strictly in Dexie (`localState`),
 * never synced to D1 and never included in portable backups.
 */
export interface LocalStateEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

export const cachedUserProfileSchema = z.object({
  email: z.string().min(1),
  displayName: z.string().min(1),
  pictureUrl: z.string().nullable(),
  signedInOnce: z.literal(true),
});
export type CachedUserProfile = z.infer<typeof cachedUserProfileSchema>;

export const deviceLocalStateSchema = z.object({
  deviceId: entityIdSchema,
  lastSyncedSeq: z.number().int().nonnegative(),
  lastSyncedAt: isoUtcSchema.nullable(),
  bootstrapCompleted: z.boolean(),
  privacyMaskEnabled: z.boolean(),
  pinEnabled: z.boolean(),
  pinTimeoutMinutes: z.number().int().nonnegative(),
  pinSaltHex: z.string().nullable(),
  pinHashHex: z.string().nullable(),
  cachedProfile: cachedUserProfileSchema.nullable(),
  lastBackupPromptDismissedAt: isoUtcSchema.nullable(),
});
export type DeviceLocalState = z.infer<typeof deviceLocalStateSchema>;
