import { useState } from 'react';
import {
  DEFAULT_DAILY_CHECK_IN_ENABLED,
  DEFAULT_DAILY_CHECK_IN_TIME,
  DEFAULT_TUITION_REMINDER_ENABLED,
  DEFAULT_UPCOMING_BILL_REMINDER_DAYS,
  DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED,
} from '../../../shared/constants';
import { BellIcon } from '../../components/Icons';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useReminderEngine } from './reminder-context';
import { updateReminderPreferences } from './reminder-service';

function ReminderScheduleForm({
  dailyEnabled,
  initialTime,
  initialBillDays,
  onSaved,
}: {
  dailyEnabled: boolean;
  initialTime: string;
  initialBillDays: string;
  onSaved: (msg: string) => void;
}) {
  const [timeDraft, setTimeDraft] = useState(initialTime);
  const [billDaysDraft, setBillDaysDraft] = useState(initialBillDays);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [daysError, setDaysError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const commitSchedule = () => {
    setTimeError(null);
    setDaysError(null);

    const timeValid = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeDraft);
    if (!timeValid) {
      setTimeError('Use valid 24-hour HH:MM time.');
      document.getElementById('reminder-checkin-time')?.focus();
      return;
    }

    const trimmed = billDaysDraft.trim();
    const parsedDays = trimmed.length === 0 ? Number.NaN : Number(trimmed);
    if (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 30) {
      setDaysError('Enter a whole number from 0 to 30.');
      document.getElementById('reminder-bill-days')?.focus();
      return;
    }

    setSaving(true);
    void updateReminderPreferences(getDefaultSyncOutbox(), getAppDb(), {
      dailyCheckInTime: timeDraft,
      upcomingBillReminderDays: parsedDays,
    })
      .then(() => {
        onSaved('Reminder schedule saved.');
      })
      .catch((err: unknown) => {
        setDaysError(err instanceof Error ? err.message : 'Unable to save schedule.');
      })
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        commitSchedule();
      }}
      className="space-y-4 border-b border-[var(--border-subtle)] pb-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label
            htmlFor="reminder-checkin-time"
            className="block text-sm font-medium text-[var(--text-primary)]"
          >
            Daily Check-In Time
          </label>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Shows the check-in banner after this local time when zero expenses are logged today.
          </p>
        </div>
        <div className="space-y-1 text-right">
          <input
            id="reminder-checkin-time"
            name="dailyCheckInTime"
            type="time"
            disabled={!dailyEnabled || saving}
            value={timeDraft}
            onChange={(event) => {
              setTimeDraft(event.target.value);
              setTimeError(null);
            }}
            className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-sm text-[var(--text-primary)] tabular-nums disabled:opacity-50"
          />
          {timeError !== null ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {timeError}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label
            htmlFor="reminder-bill-days"
            className="block text-sm font-medium text-[var(--text-primary)]"
          >
            Upcoming Fixed Bill Lead Days
          </label>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Show upcoming bills and expected tuitions due within this many days (0–30). Overdue
            items stay visible until settled or skipped.
          </p>
        </div>
        <div className="space-y-1 text-right">
          <input
            id="reminder-bill-days"
            name="upcomingBillReminderDays"
            type="number"
            inputMode="numeric"
            min={0}
            max={30}
            step={1}
            disabled={saving}
            value={billDaysDraft}
            onChange={(event) => {
              setBillDaysDraft(event.target.value);
              setDaysError(null);
            }}
            className="h-9 w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-sm text-[var(--text-primary)] tabular-nums disabled:opacity-50"
          />
          {daysError !== null ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {daysError}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Schedule'}
        </button>
      </div>
    </form>
  );
}

export function RemindersSettingsView() {
  const { preferences, timeZone, localTimeHHMM } = usePreferences();
  const {
    meta: { backupHookRegistered },
  } = useReminderEngine();
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const dailyEnabled = preferences?.dailyCheckInEnabled ?? DEFAULT_DAILY_CHECK_IN_ENABLED;
  const dailyTime = preferences?.dailyCheckInTime ?? DEFAULT_DAILY_CHECK_IN_TIME;
  const billDays = preferences?.upcomingBillReminderDays ?? DEFAULT_UPCOMING_BILL_REMINDER_DAYS;
  const tuitionEnabled = preferences?.tuitionReminderEnabled ?? DEFAULT_TUITION_REMINDER_ENABLED;
  const weeklyBackupEnabled =
    preferences?.weeklyBackupReminderEnabled ?? DEFAULT_WEEKLY_BACKUP_REMINDER_ENABLED;

  const saveToggle = (patch: Parameters<typeof updateReminderPreferences>[2]) => {
    setError(null);
    setSavedNotice(null);
    void updateReminderPreferences(getDefaultSyncOutbox(), getAppDb(), patch)
      .then(() => {
        setSavedNotice('Reminder settings saved.');
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save reminder settings.');
      });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">In-App Smart Reminders</h2>
        <p className="mt-1 max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
          Reminders appear strictly inside FinPulse while offline — zero browser notification
          permissions, zero push servers, and zero background tracking. Current local time in{' '}
          <span translate="no">{timeZone}</span>:{' '}
          <span className="tabular-nums">{localTimeHHMM}</span>.
        </p>
      </div>

      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <div className="border-b border-[var(--border-subtle)] pb-4">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              name="dailyCheckInEnabled"
              checked={dailyEnabled}
              onChange={(event) => {
                saveToggle({ dailyCheckInEnabled: event.target.checked });
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-[var(--text-primary)]">
                Daily Expense Check-In Banner
              </span>
              <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                Triggers when zero expenses are logged today (transfers, income, and adjustments
                don’t count).
              </span>
            </span>
          </label>
        </div>

        <ReminderScheduleForm
          key={`${dailyTime}:${String(billDays)}`}
          dailyEnabled={dailyEnabled}
          initialTime={dailyTime}
          initialBillDays={String(billDays)}
          onSaved={(msg) => {
            setError(null);
            setSavedNotice(msg);
          }}
        />

        {/* Tuition Reminder Toggle */}
        <div className="border-b border-[var(--border-subtle)] pb-4">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              name="tuitionReminderEnabled"
              checked={tuitionEnabled}
              onChange={(event) => {
                saveToggle({ tuitionReminderEnabled: event.target.checked });
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
            />
            <span>
              <span className="block text-sm font-medium text-[var(--text-primary)]">
                Expected &amp; Overdue Tuition Reminders
              </span>
              <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                Highlights unpaid or partial student fees due within your lead-day window.
              </span>
            </span>
          </label>
        </div>

        {/* Weekly Backup Reminder Hook Toggle */}
        <div>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              name="weeklyBackupReminderEnabled"
              checked={weeklyBackupEnabled}
              onChange={(event) => {
                saveToggle({ weeklyBackupReminderEnabled: event.target.checked });
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
            />
            <span>
              <span className="block text-sm font-medium text-[var(--text-primary)]">
                Weekly Backup Reminder
              </span>
              <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                {backupHookRegistered
                  ? 'Active — nudges you when your last backup is more than 7 days old.'
                  : 'Ready for Phases 11–12 portable JSON and Google Drive backups (stays quiet until backup tracking connects).'}
              </span>
            </span>
          </label>
        </div>

        {error !== null ? (
          <p role="alert" aria-live="polite" className="text-xs text-[var(--status-rose-fg)]">
            {error}
          </p>
        ) : null}
        {savedNotice !== null ? (
          <p role="status" aria-live="polite" className="text-xs text-[var(--status-emerald-fg)]">
            {savedNotice}
          </p>
        ) : null}
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-xs leading-relaxed text-[var(--text-muted)]">
        <BellIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
        <p>
          Dismissing a banner hides it for the rest of today only and resets automatically at
          midnight in <span translate="no">{timeZone}</span>.
        </p>
      </div>
    </div>
  );
}
