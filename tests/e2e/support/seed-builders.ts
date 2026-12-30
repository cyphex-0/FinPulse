import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
} from '../../../src/shared/seeds';
import type { Transaction } from '../../../src/shared/schema';
import type { SyncPushRecord } from '../../../src/shared/sync';

export const SEED_DEVICE_ID = 'e2e-seed-device';
export const SEED_NOW_ISO = '2026-12-01T06:00:00.000Z';

export interface DeterministicIds {
  cashWalletId: string;
  bkashWalletId: string;
  savingsWalletId: string;
  foodSubId: string;
  transportSubId: string;
  personalSubId: string;
  wifiSubId: string;
  tuitionSubId: string;
  generalParentId: string;
}

export function buildDeterministicStarterRecords(options?: {
  openingEffectiveDate?: string;
  cashOpeningPaisa?: number;
  bkashOpeningPaisa?: number;
  savingsOpeningPaisa?: number;
}): { records: SyncPushRecord[]; ids: DeterministicIds } {
  let counter = 0;
  const ctx = {
    deviceId: SEED_DEVICE_ID,
    nowIso: SEED_NOW_ISO,
    idFactory: () => {
      counter += 1;
      return `seed-${String(counter).padStart(4, '0')}`;
    },
  };

  const prefs = createDefaultPreferences(ctx);
  const categories = createStarterCategories(ctx);
  const wallets = createStarterWallets(ctx, {
    openingEffectiveDate: options?.openingEffectiveDate ?? '2026-12-01',
  });

  const cashWallet = wallets.find((w) => w.name === 'মানিব্যাগ');
  const bkashWallet = wallets.find((w) => w.name === 'bKash');
  const savingsWallet = wallets.find((w) => w.name === 'Savings Wallet');
  if (cashWallet !== undefined) {
    cashWallet.openingBalancePaisa = options?.cashOpeningPaisa ?? 30000;
  }
  if (bkashWallet !== undefined) {
    bkashWallet.openingBalancePaisa = options?.bkashOpeningPaisa ?? 20000;
  }
  if (savingsWallet !== undefined) {
    savingsWallet.openingBalancePaisa = options?.savingsOpeningPaisa ?? 4700000;
  }

  const findCat = (name: string) => categories.find((c) => c.name === name)?.id ?? '';

  const records: SyncPushRecord[] = [
    { table: 'appPreferences', record: prefs },
    ...categories.map((record): SyncPushRecord => ({ table: 'categories', record })),
    ...wallets.map((record): SyncPushRecord => ({ table: 'wallets', record })),
  ];

  return {
    records,
    ids: {
      cashWalletId: cashWallet?.id ?? '',
      bkashWalletId: bkashWallet?.id ?? '',
      savingsWalletId: savingsWallet?.id ?? '',
      foodSubId: findCat('Food'),
      transportSubId: findCat('Transport'),
      personalSubId: findCat('Personal Care'),
      wifiSubId: findCat('Wi-Fi / Internet'),
      tuitionSubId: findCat('Tuition'),
      generalParentId:
        categories.find((c) => c.parentId === null && c.name === 'General')?.id ?? '',
    },
  };
}

export function makeEnvelope(id: string, deviceId = SEED_DEVICE_ID, updatedAt = SEED_NOW_ISO) {
  return {
    id,
    createdAt: updatedAt,
    updatedAt,
    deletedAt: null,
    deviceId,
    syncSeq: 0,
  };
}

export function makeTransactionRecord(
  overrides: Pick<Transaction, 'id' | 'kind' | 'date' | 'totalAmountPaisa' | 'walletId'> &
    Partial<Transaction>,
): SyncPushRecord {
  const occurredAt = overrides.occurredAt ?? `${overrides.date}T10:00:00.000Z`;
  const env = makeEnvelope(
    overrides.id,
    overrides.deviceId ?? SEED_DEVICE_ID,
    overrides.updatedAt ?? SEED_NOW_ISO,
  );
  return {
    table: 'transactions',
    record: {
      ...env,
      deletedAt: overrides.deletedAt ?? null,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: null,
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
      ...overrides,
      occurredAt,
    },
  };
}
