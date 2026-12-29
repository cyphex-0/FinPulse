import { computeTuitionBoard } from '../../../shared/accounting/analytics-and-tuition';
import type {
  AccountingSnapshot,
  TuitionStatus,
  TuitionStudentBoardItem,
} from '../../../shared/accounting/types';
import {
  clampDayToMonth,
  isValidMonthKey,
  type LocalDate,
  type MonthKey,
} from '../../../shared/calendar';
import { assertSafePaisa, subPaisa, sumPaisa, type Paisa } from '../../../shared/money';
import type { Category, TuitionStudent, Wallet } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox } from '../../sync/outbox';
import {
  findDefaultTuitionSubCategory,
  resolveDefaultIncomeWallet,
} from '../income/income-service';

export interface CreateTuitionStudentInput {
  id?: string;
  name: string;
  monthlyFeePaisa: Paisa;
  expectedSalaryDay: number;
  defaultWalletId: string | null;
  note?: string | null;
}

export interface UpdateTuitionStudentPatch {
  name?: string;
  monthlyFeePaisa?: Paisa;
  expectedSalaryDay?: number;
  defaultWalletId?: string | null;
  note?: string | null;
}

export interface MarkTuitionPaidDefaults {
  amountPaisa: Paisa;
  walletId: string;
  subCategoryId: string;
  date: LocalDate;
  note: string;
}

export interface PendingTuitionItem {
  studentId: string;
  name: string;
  monthlyFeePaisa: Paisa;
  receivedPaisa: Paisa;
  remainingPaisa: Paisa;
  status: Exclude<TuitionStatus, 'PAID'>;
  expectedDate: LocalDate;
  daysUntilDue: number;
  isOverdue: boolean;
  defaultWalletId: string | null;
}

export interface PendingTuitionSummary {
  monthKey: MonthKey;
  items: PendingTuitionItem[];
  pendingCount: number;
  pendingTotalPaisa: Paisa;
}

const MS_PER_DAY = 86_400_000;

function normalizeStudentName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Student name cannot be empty.');
  }
  if (trimmed.length > 120) {
    throw new Error('Student name must be 120 characters or fewer.');
  }
  return trimmed;
}

function normalizeSalaryDay(day: number): number {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error('Expected salary day must be a whole number between 1 and 31.');
  }
  return day;
}

function cleanNote(note: string | null | undefined): string | null {
  if (note === undefined || note === null) {
    return null;
  }
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function diffDaysLocal(targetDate: LocalDate, fromDate: LocalDate): number {
  const [ty, tm, td] = targetDate.split('-').map(Number);
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const tUtc = Date.UTC(ty ?? 0, (tm ?? 1) - 1, td ?? 1);
  const fUtc = Date.UTC(fy ?? 0, (fm ?? 1) - 1, fd ?? 1);
  return Math.round((tUtc - fUtc) / MS_PER_DAY);
}

/**
 * Resolves pre-fill defaults for `MarkTuitionPaidDrawer`:
 * - When `PARTIAL`, pre-fills strictly `max(0, monthlyFee - received)` instead of the full fee.
 * - Falls back cleanly to `resolveDefaultIncomeWallet(wallets)` when the student's
 *   `defaultWalletId` is null, archived, or deleted.
 */
export function resolveMarkTuitionPaidDefaults(
  student: TuitionStudent,
  boardItem: TuitionStudentBoardItem | undefined,
  wallets: readonly Wallet[],
  categories: readonly Category[],
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): MarkTuitionPaidDefaults {
  const received = boardItem?.receivedPaisa ?? 0;
  const remaining = subPaisa(student.monthlyFeePaisa, received);
  const amountPaisa =
    boardItem?.status === 'PARTIAL' && remaining > 0 ? remaining : student.monthlyFeePaisa;

  const preferredWallet =
    student.defaultWalletId !== null
      ? wallets.find(
          (w) => w.id === student.defaultWalletId && w.deletedAt === null && !w.isArchived,
        )
      : undefined;
  const fallbackWallet = resolveDefaultIncomeWallet(wallets);
  const walletId = preferredWallet?.id ?? fallbackWallet?.id ?? '';

  const tuitionSub = findDefaultTuitionSubCategory(categories);
  const date: LocalDate =
    todayLocalDate.slice(0, 7) === monthKey
      ? todayLocalDate
      : clampDayToMonth(monthKey, student.expectedSalaryDay);

  const label = boardItem?.status === 'PARTIAL' ? 'Tuition balance' : 'Tuition';
  return {
    amountPaisa,
    walletId,
    subCategoryId: tuitionSub?.id ?? '',
    date,
    note: `${student.name} — ${label} (${monthKey})`,
  };
}

/**
 * Pure pending-tuition selector exported for Phase 8 (Review Ritual & In-App Reminders)
 * and Phase 9 (Home Upcoming Strip). Strictly delegates status math to Phase 3's
 * `computeTuitionBoard` and clamps expected salary days 29–31 cleanly.
 */
export function computePendingTuitionItems(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): PendingTuitionSummary {
  const board = computeTuitionBoard(snapshot, monthKey);
  const items: PendingTuitionItem[] = [];

  for (const row of board.students) {
    if (row.status === 'PAID') {
      continue;
    }
    const expectedDate = clampDayToMonth(monthKey, row.expectedSalaryDay);
    const daysUntilDue = diffDaysLocal(expectedDate, todayLocalDate);
    items.push({
      studentId: row.studentId,
      name: row.name,
      monthlyFeePaisa: row.monthlyFeePaisa,
      receivedPaisa: row.receivedPaisa,
      remainingPaisa: row.remainingPaisa,
      status: row.status,
      expectedDate,
      daysUntilDue,
      isOverdue: daysUntilDue < 0,
      defaultWalletId: row.defaultWalletId,
    });
  }

  items.sort(
    (a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.name.localeCompare(b.name),
  );

  return {
    monthKey,
    items,
    pendingCount: items.length,
    pendingTotalPaisa: sumPaisa(items.map((item) => item.remainingPaisa)),
  };
}

export async function createTuitionStudent(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateTuitionStudentInput,
): Promise<TuitionStudent> {
  const name = normalizeStudentName(input.name);
  const monthlyFeePaisa = assertSafePaisa(input.monthlyFeePaisa, 'Monthly fee');
  if (monthlyFeePaisa <= 0) {
    throw new Error('Monthly tuition fee must be greater than 0.');
  }
  const expectedSalaryDay = normalizeSalaryDay(input.expectedSalaryDay);

  if (input.defaultWalletId !== null) {
    const wallet = await db.wallets.get(input.defaultWalletId);
    if (wallet === undefined || wallet.deletedAt !== null || wallet.isArchived) {
      throw new Error('Select an active default wallet or choose None.');
    }
  }

  return outbox.putSyncedRecord('tuitionStudents', {
    id: input.id ?? crypto.randomUUID(),
    name,
    monthlyFeePaisa,
    expectedSalaryDay,
    defaultWalletId: input.defaultWalletId,
    isArchived: false,
    archivedFromMonth: null,
    note: cleanNote(input.note),
  });
}

export async function updateTuitionStudent(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  studentId: string,
  patch: UpdateTuitionStudentPatch,
): Promise<TuitionStudent> {
  const existing = await db.tuitionStudents.get(studentId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Tuition student not found.');
  }

  const nextName = patch.name !== undefined ? normalizeStudentName(patch.name) : existing.name;
  const nextFee =
    patch.monthlyFeePaisa !== undefined
      ? assertSafePaisa(patch.monthlyFeePaisa, 'Monthly fee')
      : existing.monthlyFeePaisa;
  if (nextFee <= 0) {
    throw new Error('Monthly tuition fee must be greater than 0.');
  }
  const nextDay =
    patch.expectedSalaryDay !== undefined
      ? normalizeSalaryDay(patch.expectedSalaryDay)
      : existing.expectedSalaryDay;

  let nextWalletId =
    patch.defaultWalletId !== undefined ? patch.defaultWalletId : existing.defaultWalletId;
  if (nextWalletId !== null && nextWalletId !== existing.defaultWalletId) {
    const wallet = await db.wallets.get(nextWalletId);
    if (wallet === undefined || wallet.deletedAt !== null || wallet.isArchived) {
      throw new Error('Select an active default wallet or choose None.');
    }
  }
  if (patch.defaultWalletId === null) {
    nextWalletId = null;
  }

  return outbox.putSyncedRecord('tuitionStudents', {
    ...existing,
    name: nextName,
    monthlyFeePaisa: nextFee,
    expectedSalaryDay: nextDay,
    defaultWalletId: nextWalletId,
    note: patch.note !== undefined ? cleanNote(patch.note) : existing.note,
  });
}

export async function archiveTuitionStudent(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  studentId: string,
  archivedFromMonth: MonthKey,
): Promise<TuitionStudent> {
  if (!isValidMonthKey(archivedFromMonth)) {
    throw new Error('Select a valid archive month (YYYY-MM).');
  }
  const existing = await db.tuitionStudents.get(studentId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Tuition student not found.');
  }
  return outbox.putSyncedRecord('tuitionStudents', {
    ...existing,
    isArchived: true,
    archivedFromMonth,
  });
}

export async function unarchiveTuitionStudent(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  studentId: string,
): Promise<TuitionStudent> {
  const existing = await db.tuitionStudents.get(studentId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Tuition student not found.');
  }
  return outbox.putSyncedRecord('tuitionStudents', {
    ...existing,
    isArchived: false,
    archivedFromMonth: null,
  });
}

export async function softDeleteTuitionStudentIfUnreferenced(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  studentId: string,
): Promise<TuitionStudent | null> {
  const existing = await db.tuitionStudents.get(studentId);
  if (existing === undefined || existing.deletedAt !== null) {
    return null;
  }
  const linkedTxs = (
    await db.transactions.where('tuitionStudentId').equals(studentId).toArray()
  ).filter((tx) => tx.deletedAt === null);
  if (linkedTxs.length > 0) {
    throw new Error(
      `This student has ${String(linkedTxs.length)} linked income transaction${linkedTxs.length === 1 ? '' : 's'}. Archive the student instead to preserve historical Tuition Boards.`,
    );
  }
  return outbox.softDeleteSyncedRecord('tuitionStudents', studentId);
}
