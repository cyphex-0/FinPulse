import { useState } from 'react';
import {
  AlertTriangleIcon,
  BellIcon,
  GraduationCapIcon,
  RepeatIcon,
  ShieldIcon,
  XIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useIncomeDrawer } from '../income/income-context';
import { useRecurring } from '../recurring/recurring-context';
import { skipOccurrenceCycle } from '../recurring/recurring-service';
import { useQuickAdd } from '../transactions/quick-add-context';
import { useReminderEngine } from './reminder-context';
import type { ReminderBannerItem } from './reminder-engine';

function BannerIcon({ kind }: { kind: ReminderBannerItem['kind'] }) {
  switch (kind) {
    case 'bill_overdue':
      return <AlertTriangleIcon className="h-4 w-4 shrink-0" />;
    case 'bill_upcoming':
      return <RepeatIcon className="h-4 w-4 shrink-0" />;
    case 'tuition_overdue':
    case 'tuition_upcoming':
      return <GraduationCapIcon className="h-4 w-4 shrink-0" />;
    case 'weekly_backup':
      return <ShieldIcon className="h-4 w-4 shrink-0" />;
    case 'daily_checkin':
      return <BellIcon className="h-4 w-4 shrink-0" />;
  }
}

function getSeverityClasses(severity: ReminderBannerItem['severity']): string {
  switch (severity) {
    case 'rose':
      return 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]';
    case 'amber':
      return 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]';
    case 'emerald':
      return 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]';
    case 'slate':
      return 'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]';
  }
}

/**
 * Exported Dashboard-ready In-App Smart Reminder Banner Container for Phase 9.
 * 100% offline, dismissible per day/item, zero browser Notification permissions.
 */
export function ReminderBannerContainer({
  maxVisible = 4,
  onOpenBackupSettings,
}: {
  maxVisible?: number;
  onOpenBackupSettings?: () => void;
}) {
  const {
    state: { banners },
    actions: { dismissBanner },
  } = useReminderEngine();
  const {
    actions: { openNewExpense },
  } = useQuickAdd();
  const {
    actions: { openMarkBillPaid },
  } = useRecurring();
  const {
    actions: { openMarkTuitionPaid },
  } = useIncomeDrawer();
  const [expanded, setExpanded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (banners.length === 0) {
    return null;
  }

  const visible = expanded ? banners : banners.slice(0, maxVisible);
  const hiddenCount = Math.max(0, banners.length - visible.length);

  return (
    <section aria-label="In-app reminders" className="space-y-2">
      {actionError !== null ? (
        <p role="alert" aria-live="polite" className="text-xs text-[var(--status-rose-fg)]">
          {actionError}
        </p>
      ) : null}

      {visible.map((banner) => (
        <div
          key={banner.id}
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${getSeverityClasses(banner.severity)}`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <span className="mt-0.5">
              <BannerIcon kind={banner.kind} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[var(--text-primary)]">
                {banner.title}
                {banner.amountPaisa !== null ? (
                  <>
                    {' '}
                    · <MoneyAmount paisa={banner.amountPaisa} className="tabular-nums" />
                  </>
                ) : null}
              </p>
              <p className="mt-0.5 text-[var(--text-secondary)]">{banner.description}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {banner.kind === 'daily_checkin' ? (
              <button
                type="button"
                onClick={() => {
                  openNewExpense();
                }}
                className="h-7 rounded-lg bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Log Expense
              </button>
            ) : banner.bill !== undefined ? (
              <>
                <button
                  type="button"
                  disabled={busyId === banner.id}
                  onClick={() => {
                    const b = banner.bill;
                    if (b === undefined) return;
                    openMarkBillPaid({
                      ruleId: b.ruleId,
                      cycleKey: b.cycleKey,
                      scheduledDate: b.scheduledDate,
                      estimatedAmountPaisa: b.estimatedAmountPaisa,
                      defaultWalletId: b.defaultWalletId,
                      title: b.title,
                    });
                  }}
                  className="h-7 rounded-lg bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  Mark Paid
                </button>
                <button
                  type="button"
                  disabled={busyId === banner.id}
                  onClick={() => {
                    const b = banner.bill;
                    if (b === undefined) return;
                    setActionError(null);
                    setBusyId(banner.id);
                    void skipOccurrenceCycle(getDefaultSyncOutbox(), getAppDb(), {
                      ruleId: b.ruleId,
                      cycleKey: b.cycleKey,
                      scheduledDate: b.scheduledDate,
                    })
                      .catch((err: unknown) => {
                        setActionError(err instanceof Error ? err.message : 'Unable to skip bill.');
                      })
                      .finally(() => {
                        setBusyId(null);
                      });
                  }}
                  className="h-7 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                >
                  {busyId === banner.id ? 'Skipping…' : 'Skip'}
                </button>
              </>
            ) : banner.tuition !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  const t = banner.tuition;
                  if (t === undefined) return;
                  openMarkTuitionPaid(t.studentId, t.monthKey);
                }}
                className="h-7 rounded-lg bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Mark Paid
              </button>
            ) : banner.backup !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  if (banner.backup?.onAction !== undefined) {
                    banner.backup.onAction();
                  } else {
                    onOpenBackupSettings?.();
                  }
                }}
                className="h-7 rounded-lg bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                {banner.backup.actionLabel}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => {
                void dismissBanner(banner.id);
              }}
              aria-label={`Dismiss ${banner.title} for today`}
              title="Dismiss for today"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--text-primary)]"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}

      {hiddenCount > 0 || (expanded && banners.length > maxVisible) ? (
        <button
          type="button"
          onClick={() => {
            setExpanded((prev) => !prev);
          }}
          className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          {expanded
            ? 'Show fewer reminders'
            : `Show ${String(hiddenCount)} more reminder${hiddenCount === 1 ? '' : 's'}`}
        </button>
      ) : null}
    </section>
  );
}
