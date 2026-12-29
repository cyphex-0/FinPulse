import { compareAscii } from '../../../shared/accounting/normalize';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import type { LocalDate, MonthKey } from '../../../shared/calendar';
import {
  DEFAULT_DAILY_CHECK_IN_ENABLED,
  DEFAULT_DAILY_CHECK_IN_TIME,
  DEFAULT_TUITION_REMINDER_ENABLED,
  DEFAULT_UPCOMING_BILL_REMINDER_DAYS,
  DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED,
} from '../../../shared/constants';
import type { Paisa } from '../../../shared/money';
import type { AppPreferences, Transaction } from '../../../shared/schema';
import { buildUpcomingBillItems } from '../recurring/recurring-service';
import { computePendingTuitionItems } from '../tuition/tuition-service';

export type ReminderKind =
  | 'daily_checkin'
  | 'bill_overdue'
  | 'bill_upcoming'
  | 'tuition_overdue'
  | 'tuition_upcoming'
  | 'weekly_backup';

export type ReminderSeverity = 'emerald' | 'amber' | 'rose' | 'slate';

export interface ReminderBackupStatus {
  /** ISO UTC timestamp of the last successful local/Drive backup, or null if never backed up. */
  lastBackupAt: string | null;
  /** Threshold in days before nudging the user (default 7). */
  daysThreshold?: number;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ReminderPreferencesSubset {
  dailyCheckInEnabled: boolean;
  dailyCheckInTime: string;
  upcomingBillReminderDays: number;
  tuitionReminderEnabled: boolean;
  weeklyBackupReminderEnabled: boolean;
}

export interface ReminderBannerItem {
  id: string;
  kind: ReminderKind;
  severity: ReminderSeverity;
  title: string;
  /** Strictly free of raw currency symbols — monetary values live in `amountPaisa`. */
  description: string;
  amountPaisa: Paisa | null;
  bill?: {
    ruleId: string;
    title: string;
    cycleKey: string;
    scheduledDate: LocalDate;
    estimatedAmountPaisa: Paisa;
    occurrenceId: string | null;
    defaultWalletId: string | null;
    mode: 'reserve_manual' | 'auto_deduct';
  };
  tuition?: {
    studentId: string;
    monthKey: MonthKey;
    expectedDate: LocalDate;
  };
  backup?: {
    actionLabel: string;
    onAction?: () => void;
  };
}

export interface ReminderEvaluationInput {
  snapshot: AccountingSnapshot;
  preferences:
    Pick<AppPreferences, keyof ReminderPreferencesSubset> | ReminderPreferencesSubset | null;
  todayLocalDate: LocalDate;
  localTimeHHMM: string;
  nowMs: number;
  dismissals: Readonly<Record<string, LocalDate>>;
  backupStatus: ReminderBackupStatus | null;
}

const MS_PER_DAY = 86_400_000;
const DEFAULT_BACKUP_DAYS = 7;

const KIND_PRIORITY: Readonly<Record<ReminderKind, number>> = {
  bill_overdue: 0,
  tuition_overdue: 1,
  daily_checkin: 2,
  bill_upcoming: 3,
  tuition_upcoming: 4,
  weekly_backup: 5,
};

/**
 * Counts strictly active (`deletedAt === null`) `kind === 'expense'` transactions dated
 * `todayLocalDate` (excludes transfers, income, balance adjustments, and debt movements).
 */
export function countActiveExpensesOnDate(
  transactions: readonly Transaction[],
  todayLocalDate: LocalDate,
): number {
  let count = 0;
  for (const tx of transactions) {
    if (tx.deletedAt === null && tx.kind === 'expense' && tx.date === todayLocalDate) {
      count += 1;
    }
  }
  return count;
}

function isDismissedToday(
  dismissals: Readonly<Record<string, LocalDate>>,
  id: string,
  todayLocalDate: LocalDate,
): boolean {
  return dismissals[id] === todayLocalDate;
}

function formatDueRelative(daysUntilDue: number): string {
  if (daysUntilDue === 0) {
    return 'Due today';
  }
  if (daysUntilDue === 1) {
    return 'Due tomorrow';
  }
  if (daysUntilDue > 1) {
    return `Due in ${String(daysUntilDue)} days`;
  }
  const overdueDays = Math.abs(daysUntilDue);
  return overdueDays === 1 ? 'Overdue by 1 day' : `Overdue by ${String(overdueDays)} days`;
}

/**
 * 100% pure offline In-App Smart Reminder evaluator (Option C — zero push infra,
 * zero Notification API, zero Durable Objects, zero Cron Triggers).
 */
export function evaluateInAppReminders(input: ReminderEvaluationInput): ReminderBannerItem[] {
  const { snapshot, preferences, todayLocalDate, localTimeHHMM, nowMs, dismissals, backupStatus } =
    input;

  const dailyCheckInEnabled = preferences?.dailyCheckInEnabled ?? DEFAULT_DAILY_CHECK_IN_ENABLED;
  const dailyCheckInTime = preferences?.dailyCheckInTime ?? DEFAULT_DAILY_CHECK_IN_TIME;
  const upcomingBillDays =
    preferences?.upcomingBillReminderDays ?? DEFAULT_UPCOMING_BILL_REMINDER_DAYS;
  const tuitionReminderEnabled =
    preferences?.tuitionReminderEnabled ?? DEFAULT_TUITION_REMINDER_ENABLED;
  const weeklyBackupEnabled =
    preferences?.weeklyBackupReminderEnabled ?? DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED;

  const items: ReminderBannerItem[] = [];

  // 1. Daily check-in (e.g. after 22:00 if 0 expenses logged today).
  if (dailyCheckInEnabled && localTimeHHMM >= dailyCheckInTime) {
    const id = 'daily-checkin';
    if (
      !isDismissedToday(dismissals, id, todayLocalDate) &&
      countActiveExpensesOnDate(snapshot.transactions, todayLocalDate) === 0
    ) {
      items.push({
        id,
        kind: 'daily_checkin',
        severity: 'slate',
        title: 'No expenses logged today',
        description: `It’s past ${dailyCheckInTime}. Log any quick cash or mobile spends so today stays accurate.`,
        amountPaisa: null,
      });
    }
  }

  // 2. Upcoming & overdue fixed bills (includes virtual unmaterialized future auto_deduct).
  const bills = buildUpcomingBillItems(snapshot, todayLocalDate, upcomingBillDays);
  for (const bill of bills) {
    const id = `bill:${bill.ruleId}:${bill.cycleKey}`;
    if (isDismissedToday(dismissals, id, todayLocalDate)) {
      continue;
    }
    const kind: ReminderKind = bill.isOverdue ? 'bill_overdue' : 'bill_upcoming';
    items.push({
      id,
      kind,
      severity: bill.isOverdue ? 'rose' : 'amber',
      title: bill.isOverdue ? `Overdue bill: ${bill.title}` : `Upcoming bill: ${bill.title}`,
      description: `${formatDueRelative(bill.daysUntilDue)} · ${bill.scheduledDate}${bill.mode === 'auto_deduct' ? ' · Auto-deduct' : ''}`,
      amountPaisa: bill.amountPaisa,
      bill: {
        ruleId: bill.ruleId,
        title: bill.title,
        cycleKey: bill.cycleKey,
        scheduledDate: bill.scheduledDate,
        estimatedAmountPaisa: bill.amountPaisa,
        occurrenceId: bill.occurrenceId,
        defaultWalletId: bill.defaultWalletId,
        mode: bill.mode,
      },
    });
  }

  // 3. Expected & overdue tuition payments for active month.
  if (tuitionReminderEnabled) {
    const currentMonthKey = todayLocalDate.slice(0, 7);
    const pendingTuition = computePendingTuitionItems(snapshot, currentMonthKey, todayLocalDate);
    for (const student of pendingTuition.items) {
      if (!student.isOverdue && student.daysUntilDue > upcomingBillDays) {
        continue;
      }
      const id = `tuition:${student.studentId}:${currentMonthKey}`;
      if (isDismissedToday(dismissals, id, todayLocalDate)) {
        continue;
      }
      const kind: ReminderKind = student.isOverdue ? 'tuition_overdue' : 'tuition_upcoming';
      items.push({
        id,
        kind,
        severity: student.isOverdue ? 'rose' : 'emerald',
        title: student.isOverdue
          ? `Overdue tuition: ${student.name}`
          : `Expected tuition: ${student.name}`,
        description: `${formatDueRelative(student.daysUntilDue)} · ${student.expectedDate}`,
        amountPaisa: student.remainingPaisa,
        tuition: {
          studentId: student.studentId,
          monthKey: currentMonthKey,
          expectedDate: student.expectedDate,
        },
      });
    }
  }

  // 4. Pluggable weekly backup reminder hook (inert until Phases 11–12 register backupStatus).
  if (weeklyBackupEnabled && backupStatus !== null) {
    const id = 'weekly-backup';
    if (!isDismissedToday(dismissals, id, todayLocalDate)) {
      const thresholdDays = backupStatus.daysThreshold ?? DEFAULT_BACKUP_DAYS;
      const lastMs =
        backupStatus.lastBackupAt !== null ? Date.parse(backupStatus.lastBackupAt) : Number.NaN;
      const daysSince = Number.isNaN(lastMs)
        ? Number.POSITIVE_INFINITY
        : (nowMs - lastMs) / MS_PER_DAY;
      if (daysSince >= thresholdDays) {
        const desc = Number.isFinite(daysSince)
          ? `Last backup was ${String(Math.floor(daysSince))} days ago. Save a fresh snapshot to stay protected.`
          : 'No backup snapshot recorded yet. Export or back up your workspace for extra safety.';
        items.push({
          id,
          kind: 'weekly_backup',
          severity: 'slate',
          title: 'Weekly backup reminder',
          description: desc,
          amountPaisa: null,
          backup: {
            actionLabel: backupStatus.actionLabel ?? 'Open Backups',
            ...(backupStatus.onAction !== undefined ? { onAction: backupStatus.onAction } : {}),
          },
        });
      }
    }
  }

  items.sort((a, b) => KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] || compareAscii(a.id, b.id));
  return items;
}
