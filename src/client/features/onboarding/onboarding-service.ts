import {
  isValidLocalDate,
  isValidMonthKey,
  type LocalDate,
  type MonthKey,
} from '../../../shared/calendar';
import { APP_PREFERENCES_SINGLETON_ID, DEFAULT_TIMEZONE } from '../../../shared/constants';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import type {
  AppPreferences,
  Category,
  Contact,
  DebtEntry,
  MonthlyGoal,
  TuitionStudent,
  Wallet,
} from '../../../shared/schema';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
  ensureGeneralSubCategory,
} from '../../../shared/seeds';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp } from '../../sync/outbox';
import { validateBudgetContainerPair } from '../wallets/wallet-service';

export type OnboardingGateState = 'show_wizard' | 'waiting_for_bootstrap' | 'hidden';

export interface EvaluateOnboardingGateInput {
  bootstrapCompleted: boolean;
  isBootstrapping: boolean;
  walletsLoaded: boolean;
  nonDeletedWalletCount: number;
  dismissedInSession: boolean;
}

/**
 * Pure onboarding safety gate (Journey 6 protection).
 * NEVER launches the wizard before Phase 4 bootstrap pull confirms zero wallets,
 * preventing duplicate starter wallets from racing a fresh-device cloud restore.
 */
export function evaluateOnboardingGate(input: EvaluateOnboardingGateInput): OnboardingGateState {
  if (input.dismissedInSession || input.nonDeletedWalletCount > 0) {
    return 'hidden';
  }
  if (!input.walletsLoaded || input.isBootstrapping || !input.bootstrapCompleted) {
    return 'waiting_for_bootstrap';
  }
  return 'show_wizard';
}

export interface OnboardingWalletDraft {
  id: string;
  name: string;
  icon: string;
  color: string;
  isOnBudget: boolean;
  containerType: Wallet['containerType'];
  isDefault: boolean;
  openingBalancePaisa: Paisa;
  openingEffectiveDate: LocalDate;
}

export interface OnboardingCategoryDraft {
  id: string;
  parentId: string | null;
  name: string;
  role: Category['role'];
  icon: string;
  color: string;
  sortOrder: number;
  monthlyCapPaisa: Paisa | null;
  pinToHome: boolean;
  included: boolean;
}

export interface OnboardingMonthlyGoalDraft {
  baseSpendingLimitPaisa: Paisa | null;
  savingsTargetPaisa: Paisa | null;
}

export interface OnboardingTuitionDraft {
  name: string;
  monthlyFeePaisa: Paisa;
  expectedSalaryDay: number;
  defaultWalletId: string | null;
}

export interface OnboardingOldReceivableDraft {
  contactName: string;
  amountPaisa: Paisa;
  dueDate: LocalDate | null;
  note: string | null;
}

export interface StarterOnboardingDraft {
  wallets: OnboardingWalletDraft[];
  categories: OnboardingCategoryDraft[];
}

export function buildStarterOnboardingDraft(options: {
  currentMonthKey: MonthKey;
  deviceId: string;
  nowIso?: string;
  idFactory?: () => string;
}): StarterOnboardingDraft {
  if (!isValidMonthKey(options.currentMonthKey)) {
    throw new Error('Current month key must be a valid YYYY-MM value.');
  }
  const openingEffectiveDate: LocalDate = `${options.currentMonthKey}-01`;
  const seedCtx = {
    deviceId: options.deviceId,
    ...(options.nowIso !== undefined ? { nowIso: options.nowIso } : {}),
    ...(options.idFactory !== undefined ? { idFactory: options.idFactory } : {}),
  };

  const starterWallets = createStarterWallets(seedCtx, {
    openingEffectiveDate,
    timezone: DEFAULT_TIMEZONE,
  });
  const starterCategories = createStarterCategories(seedCtx);

  return {
    wallets: starterWallets.map((w) => ({
      id: w.id,
      name: w.name,
      icon: w.icon,
      color: w.color,
      isOnBudget: w.isOnBudget,
      containerType: w.containerType,
      isDefault: w.isDefault,
      openingBalancePaisa: w.openingBalancePaisa,
      openingEffectiveDate: w.openingEffectiveDate,
    })),
    categories: starterCategories.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      name: c.name,
      role: c.role,
      icon: c.icon,
      color: c.color,
      sortOrder: c.sortOrder,
      monthlyCapPaisa: c.monthlyCapPaisa,
      pinToHome: c.pinToHome,
      included: true,
    })),
  };
}

export interface CompleteOnboardingInput {
  currentMonthKey: MonthKey;
  theme?: AppPreferences['theme'];
  wallets: readonly OnboardingWalletDraft[];
  categories: readonly OnboardingCategoryDraft[];
  monthlyGoal?: OnboardingMonthlyGoalDraft;
  tuitionStudents?: readonly OnboardingTuitionDraft[];
  oldReceivables?: readonly OnboardingOldReceivableDraft[];
}

export interface CompleteOnboardingResult {
  preferences: AppPreferences;
  wallets: Wallet[];
  categories: Category[];
  monthlyGoal: MonthlyGoal | null;
  tuitionStudents: TuitionStudent[];
  contacts: Contact[];
  debtEntries: DebtEntry[];
}

export async function completeOnboarding(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CompleteOnboardingInput,
): Promise<CompleteOnboardingResult> {
  if (!isValidMonthKey(input.currentMonthKey)) {
    throw new Error('Current month key must be a valid YYYY-MM value.');
  }

  // Server/local double-submit guard: never duplicate starter setup once wallets exist.
  const existingWallets = (await db.wallets.toArray()).filter((w) => w.deletedAt === null);
  if (existingWallets.length > 0) {
    throw new Error('Workspace is already configured because wallets already exist.');
  }

  if (input.wallets.length === 0) {
    throw new Error('Add at least one wallet to finish setup.');
  }

  const walletIdSet = new Set<string>();
  const normalizedWallets: OnboardingWalletDraft[] = input.wallets.map((w) => {
    const trimmedName = w.name.trim();
    if (trimmedName.length === 0) {
      throw new Error('Every wallet must have a name.');
    }
    validateBudgetContainerPair(w.isOnBudget, w.containerType);
    if (!isValidLocalDate(w.openingEffectiveDate)) {
      throw new Error(`Wallet "${trimmedName}" has an invalid opening effective date.`);
    }
    const safeBalance = assertSafePaisa(w.openingBalancePaisa, `${trimmedName} opening balance`);
    if (walletIdSet.has(w.id)) {
      throw new Error('Duplicate wallet ID detected during onboarding.');
    }
    walletIdSet.add(w.id);
    return {
      ...w,
      name: trimmedName,
      icon: w.icon.trim() || 'wallet',
      color: w.color.trim() || '#10b981',
      openingBalancePaisa: safeBalance,
    };
  });

  // Enforce exactly one Default wallet.
  const firstDefaultIdx = normalizedWallets.findIndex((w) => w.isDefault);
  const fallbackDefaultIdx = normalizedWallets.findIndex((w) => w.isOnBudget);
  const defaultIdx =
    firstDefaultIdx >= 0 ? firstDefaultIdx : fallbackDefaultIdx >= 0 ? fallbackDefaultIdx : 0;

  // Validate Step 4 starter tuition student defaultWalletId references against Step 1 wallets.
  const tuitionDrafts = input.tuitionStudents ?? [];
  for (const student of tuitionDrafts) {
    const sName = student.name.trim();
    if (sName.length === 0) {
      throw new Error('Tuition student name cannot be empty.');
    }
    const safeFee = assertSafePaisa(student.monthlyFeePaisa, `${sName} monthly fee`);
    if (safeFee <= 0) {
      throw new Error(`Monthly fee for "${sName}" must be greater than 0.`);
    }
    if (
      !Number.isInteger(student.expectedSalaryDay) ||
      student.expectedSalaryDay < 1 ||
      student.expectedSalaryDay > 31
    ) {
      throw new Error(`Expected salary day for "${sName}" must be between 1 and 31.`);
    }
    if (student.defaultWalletId !== null && !walletIdSet.has(student.defaultWalletId)) {
      throw new Error(
        `Default wallet selected for tuition student "${sName}" does not match a Step 1 wallet.`,
      );
    }
  }

  // Validate Step 4 old receivables.
  const receivableDrafts = input.oldReceivables ?? [];
  for (const rec of receivableDrafts) {
    const cName = rec.contactName.trim();
    if (cName.length === 0) {
      throw new Error('Receivable contact name cannot be empty.');
    }
    const safeAmt = assertSafePaisa(rec.amountPaisa, `${cName} existing receivable`);
    if (safeAmt <= 0) {
      throw new Error(`Existing receivable amount for "${cName}" must be greater than 0.`);
    }
    if (rec.dueDate !== null && !isValidLocalDate(rec.dueDate)) {
      throw new Error(`Due date for "${cName}" must be a valid YYYY-MM-DD date.`);
    }
  }

  const includedCats = input.categories.filter((c) => c.included);
  const includedParents = includedCats.filter((c) => c.parentId === null);
  const includedParentIds = new Set(includedParents.map((p) => p.id));
  const includedSubs = includedCats.filter(
    (c) => c.parentId !== null && includedParentIds.has(c.parentId),
  );

  // Ensure every parent category has an active "General" sub-category.
  const nowIso = new Date().toISOString();
  const autoGeneralSubs: Category[] = [];
  for (const parent of includedParents) {
    const parentRoleCheck = {
      id: parent.id,
      parentId: null,
      role: parent.role,
      color: parent.color,
    };
    const childMarkers = includedSubs
      .filter((s) => s.parentId === parent.id)
      .map((s) => ({ parentId: s.parentId, deletedAt: null as string | null }));
    const generated = ensureGeneralSubCategory(parentRoleCheck, childMarkers, {
      deviceId: 'onboarding',
      nowIso,
    });
    if (generated !== null) {
      autoGeneralSubs.push(generated);
    }
  }

  const ops: SyncedBatchWriteOp[] = [];

  // 1. AppPreferences (singleton, preserve existing if already synced)
  const existingPrefs = await db.appPreferences.get(APP_PREFERENCES_SINGLETON_ID);
  const basePrefs =
    existingPrefs !== undefined && existingPrefs.deletedAt === null
      ? existingPrefs
      : createDefaultPreferences({ deviceId: 'onboarding', nowIso });
  ops.push({
    table: 'appPreferences',
    record: {
      ...basePrefs,
      ...(input.theme !== undefined ? { theme: input.theme } : {}),
    },
  });

  // 2. Categories (parents strictly before sub-categories)
  includedParents.forEach((parent, index) => {
    ops.push({
      table: 'categories',
      record: {
        id: parent.id,
        name: parent.name.trim() || 'Category',
        parentId: null,
        role: parent.role,
        icon: parent.icon.trim() || 'circle',
        color: parent.color.trim() || '#64748b',
        sortOrder: index,
        monthlyCapPaisa: null,
        pinToHome: false,
        isArchived: false,
      },
    });
  });

  const parentRoleById = new Map(includedParents.map((p) => [p.id, p.role]));
  const subsPerParent = new Map<string, number>();
  for (const sub of includedSubs) {
    const parentId = sub.parentId;
    if (parentId === null) {
      continue;
    }
    const order = subsPerParent.get(parentId) ?? 0;
    subsPerParent.set(parentId, order + 1);
    const parentRole = parentRoleById.get(parentId) ?? sub.role;
    ops.push({
      table: 'categories',
      record: {
        id: sub.id,
        name: sub.name.trim() || 'General',
        parentId,
        role: parentRole,
        icon: sub.icon.trim() || 'circle',
        color: sub.color.trim() || '#64748b',
        sortOrder: order,
        monthlyCapPaisa: parentRole === 'expense' ? sub.monthlyCapPaisa : null,
        pinToHome: sub.pinToHome,
        isArchived: false,
      },
    });
  }
  for (const gen of autoGeneralSubs) {
    ops.push({
      table: 'categories',
      record: {
        id: gen.id,
        name: gen.name,
        parentId: gen.parentId,
        role: gen.role,
        icon: gen.icon,
        color: gen.color,
        sortOrder: 0,
        monthlyCapPaisa: null,
        pinToHome: false,
        isArchived: false,
      },
    });
  }

  // 3. Wallets
  normalizedWallets.forEach((w, index) => {
    ops.push({
      table: 'wallets',
      record: {
        id: w.id,
        name: w.name,
        icon: w.icon,
        color: w.color,
        sortOrder: index,
        isOnBudget: w.isOnBudget,
        containerType: w.containerType,
        isDefault: index === defaultIdx,
        openingBalancePaisa: w.openingBalancePaisa,
        openingEffectiveDate: w.openingEffectiveDate,
        isArchived: false,
      },
    });
  });

  // 4. Optional Monthly Goal for current month
  const existingGoal = await db.monthlyGoals
    .where('monthKey')
    .equals(input.currentMonthKey)
    .first();
  const hasGoalInput =
    input.monthlyGoal !== undefined &&
    (input.monthlyGoal.baseSpendingLimitPaisa !== null ||
      input.monthlyGoal.savingsTargetPaisa !== null);
  let willWriteGoal = false;
  if (hasGoalInput && input.monthlyGoal) {
    const safeLimit =
      input.monthlyGoal.baseSpendingLimitPaisa !== null
        ? assertSafePaisa(input.monthlyGoal.baseSpendingLimitPaisa, 'Max spending limit')
        : null;
    const safeTarget =
      input.monthlyGoal.savingsTargetPaisa !== null
        ? assertSafePaisa(input.monthlyGoal.savingsTargetPaisa, 'Savings target')
        : null;
    if (safeLimit !== null && safeLimit < 0) {
      throw new Error('Max spending limit cannot be negative.');
    }
    if (safeTarget !== null && safeTarget < 0) {
      throw new Error('Savings target cannot be negative.');
    }
    willWriteGoal = true;
    ops.push({
      table: 'monthlyGoals',
      record: {
        id: existingGoal?.id ?? crypto.randomUUID(),
        monthKey: input.currentMonthKey,
        baseSpendingLimitPaisa: safeLimit,
        savingsTargetPaisa: safeTarget,
        neutralizationMode: existingGoal?.neutralizationMode ?? 'none',
        manualPartialNeutralizePaisa: existingGoal?.manualPartialNeutralizePaisa ?? null,
        reviewCompletedAt: existingGoal?.reviewCompletedAt ?? null,
      },
    });
  }

  // 5. Optional Starter Tuition Students
  for (const student of tuitionDrafts) {
    ops.push({
      table: 'tuitionStudents',
      record: {
        id: crypto.randomUUID(),
        name: student.name.trim(),
        monthlyFeePaisa: student.monthlyFeePaisa,
        expectedSalaryDay: student.expectedSalaryDay,
        defaultWalletId: student.defaultWalletId,
        isArchived: false,
        archivedFromMonth: null,
        note: null,
      },
    });
  }

  // 6. Optional Starter Old/Existing Receivables (strictly zero wallet impact!)
  const entryDate: LocalDate = `${input.currentMonthKey}-01`;
  for (const rec of receivableDrafts) {
    const contactId = crypto.randomUUID();
    ops.push({
      table: 'contacts',
      record: {
        id: contactId,
        name: rec.contactName.trim(),
        direction: 'receivable',
        dueDate: rec.dueDate,
        note: rec.note !== null ? rec.note.trim() || null : null,
        isArchived: false,
      },
    });
    ops.push({
      table: 'debtEntries',
      record: {
        id: crypto.randomUUID(),
        contactId,
        eventType: 'old_existing_due',
        amountPaisa: rec.amountPaisa,
        date: entryDate,
        walletId: null,
        linkedTransactionId: null,
        countsTowardMonthlySavings: null,
        note: rec.note !== null ? rec.note.trim() || null : 'Existing receivable from setup',
      },
    });
  }

  const written = await outbox.putSyncedRecordsBatch(ops);
  const prefsRecord = written.find((w) => w.table === 'appPreferences')?.record;
  if (prefsRecord === undefined) {
    throw new Error('Failed to persist onboarding preferences.');
  }
  const byTable: CompleteOnboardingResult = {
    preferences: prefsRecord,
    wallets: written.filter((w) => w.table === 'wallets').map((w) => w.record),
    categories: written.filter((w) => w.table === 'categories').map((w) => w.record),
    monthlyGoal: willWriteGoal
      ? (written.find((w) => w.table === 'monthlyGoals')?.record ?? null)
      : null,
    tuitionStudents: written.filter((w) => w.table === 'tuitionStudents').map((w) => w.record),
    contacts: written.filter((w) => w.table === 'contacts').map((w) => w.record),
    debtEntries: written.filter((w) => w.table === 'debtEntries').map((w) => w.record),
  };

  return byTable;
}
