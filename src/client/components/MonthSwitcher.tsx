import { useMonth } from '../month/month-context';
import { ChevronLeftIcon, ChevronRightIcon } from './Icons';

export function MonthSwitcher() {
  const {
    state: { monthKey, monthLabel, isCurrentMonth },
    actions: { goPrevMonth, goNextMonth, goToCurrentMonth },
  } = useMonth();

  return (
    <div
      className="inline-flex min-w-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5"
      role="group"
      aria-label="Active month selector"
    >
      <button
        type="button"
        onClick={goPrevMonth}
        aria-label="Previous month"
        title="Previous month"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
      >
        <ChevronLeftIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={goToCurrentMonth}
        title={
          isCurrentMonth
            ? `Active month: ${monthLabel} (${monthKey})`
            : `Jump to current month (viewing ${monthKey})`
        }
        aria-label={
          isCurrentMonth
            ? `Active month ${monthLabel}`
            : `Viewing ${monthLabel}. Select to jump to current month`
        }
        className="min-w-[5.25rem] rounded-md px-2 py-1 text-center text-sm font-semibold whitespace-nowrap text-[var(--text-primary)] tabular-nums transition-colors hover:bg-[var(--surface-hover)] sm:min-w-[6rem]"
      >
        {monthLabel}
      </button>
      <button
        type="button"
        onClick={goNextMonth}
        aria-label="Next month"
        title="Next month"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
      >
        <ChevronRightIcon className="h-4 w-4" />
      </button>
    </div>
  );
}
