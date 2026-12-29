import { useMemo, useState } from 'react';
import { sumPaisa } from '../../../shared/money';
import type { Contact } from '../../../shared/schema';
import { PlusIcon, UsersIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { usePreferences } from '../../preferences/preferences-context';
import { ContactDetailDrawer } from './ContactDetailDrawer';
import { partitionContactsByStatus } from './debt-service';
import { AddDebtMovementDrawer, CreateContactWithDebtDrawer, RepayDebtDrawer } from './DebtDrawers';

export type DebtSubViewMode = 'receivables' | 'payables' | 'settled';

export function DebtLedgerView({
  mode,
  focusContactId,
  focusDebtEntryId,
  onClearFocus,
  onOpenSettings,
  onSearchHistoryForContact,
}: {
  mode: DebtSubViewMode;
  focusContactId?: string | null;
  focusDebtEntryId?: string | null;
  onClearFocus?: () => void;
  onOpenSettings?: () => void;
  onSearchHistoryForContact?: (contactName: string) => void;
}) {
  const { preferences } = usePreferences();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();

  const [createDirection, setCreateDirection] = useState<Contact['direction'] | null>(null);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(focusContactId ?? null);
  const [repayTargetId, setRepayTargetId] = useState<string | null>(null);
  const [addMoreTargetId, setAddMoreTargetId] = useState<string | null>(null);

  const liveContacts = useMemo(
    () => snapshot.contacts.filter((c) => c.deletedAt === null),
    [snapshot.contacts],
  );
  const liveEntries = useMemo(
    () => snapshot.debtEntries.filter((e) => e.deletedAt === null),
    [snapshot.debtEntries],
  );
  const contactById = useMemo(() => new Map(liveContacts.map((c) => [c.id, c])), [liveContacts]);

  const partitioned = useMemo(
    () => partitionContactsByStatus(liveContacts, liveEntries),
    [liveContacts, liveEntries],
  );

  const entryCountByContact = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of liveEntries) {
      counts.set(entry.contactId, (counts.get(entry.contactId) ?? 0) + 1);
    }
    return counts;
  }, [liveEntries]);

  const items =
    mode === 'receivables'
      ? partitioned.receivables
      : mode === 'payables'
        ? partitioned.payables
        : partitioned.settled;

  const totalPaisa = sumPaisa(items.map((item) => item.outstandingPaisa));
  const includeDirectRepayments = preferences?.includeDirectRepaymentsInMonthlySavings ?? false;

  const activeContactId = selectedContactId ?? focusContactId ?? null;
  const activeDetailContact =
    activeContactId !== null ? contactById.get(activeContactId) : undefined;
  const activeDetailBalance =
    activeDetailContact !== undefined
      ? ([...partitioned.receivables, ...partitioned.payables, ...partitioned.settled].find(
          (b) => b.contactId === activeDetailContact.id,
        )?.outstandingPaisa ?? 0)
      : 0;

  const repayContact = repayTargetId !== null ? contactById.get(repayTargetId) : undefined;
  const repayBalance =
    repayContact !== undefined
      ? (items.find((b) => b.contactId === repayContact.id)?.outstandingPaisa ?? 0)
      : 0;
  const addMoreContact = addMoreTargetId !== null ? contactById.get(addMoreTargetId) : undefined;

  const heading =
    mode === 'receivables'
      ? 'Receivables (“Owed to Me”)'
      : mode === 'payables'
        ? 'Payables (“I Owe”)'
        : 'Settled Archive';

  const subtitle =
    mode === 'receivables'
      ? 'Money others owe you. Cashflow-isolated from Income, Expense, and Spending Limits.'
      : mode === 'payables'
        ? 'Money you have borrowed. Repayments from Savings count as withdrawals.'
        : 'Contacts with ৳0 outstanding balance. Add a new entry anytime to resume.';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            {heading}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">{subtitle}</p>
        </div>

        {mode !== 'settled' ? (
          <button
            type="button"
            onClick={() => {
              setCreateDirection(mode === 'receivables' ? 'receivable' : 'payable');
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <PlusIcon className="h-4 w-4" />
            <span>{mode === 'receivables' ? 'Add Receivable' : 'Add Payable'}</span>
          </button>
        ) : null}
      </div>

      {/* Total Card (Live All-Time Balance) */}
      {mode !== 'settled' ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">
              {mode === 'receivables'
                ? 'Total Receivable (Live outstanding balances)'
                : 'Total Payable (Live outstanding balances)'}
            </p>
            <MoneyAmount
              paisa={totalPaisa}
              as="div"
              className={`mt-1.5 text-2xl font-semibold tracking-tight ${
                mode === 'receivables'
                  ? 'text-[var(--status-emerald-fg)]'
                  : 'text-[var(--status-rose-fg)]'
              }`}
            />
          </div>
          {mode === 'receivables' ? (
            <div className="max-w-[38ch] text-xs leading-relaxed text-[var(--text-muted)]">
              Repayments into Off-Budget Savings are currently{' '}
              <span className="font-semibold text-[var(--text-primary)]">
                {includeDirectRepayments ? 'included in' : 'excluded from'}
              </span>{' '}
              This Month’s Savings.{' '}
              {onOpenSettings !== undefined ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="font-semibold text-[var(--accent)] underline"
                >
                  Change in Settings
                </button>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)] tabular-nums">
              {items.length} active contact{items.length === 1 ? '' : 's'}
            </p>
          )}
        </div>
      ) : null}

      {!isLoaded ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 text-center text-sm text-[var(--text-muted)]">
          Loading ledger…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] p-8 text-center">
          <UsersIcon className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
          <h3 className="mt-2 text-base font-semibold text-[var(--text-primary)]">
            {mode === 'receivables'
              ? 'No Active Receivables'
              : mode === 'payables'
                ? 'No Active Payables'
                : 'No Settled Contacts Yet'}
          </h3>
          <p className="mx-auto mt-1 max-w-[46ch] text-sm text-[var(--text-secondary)]">
            {mode === 'receivables'
              ? 'Record new lending from a wallet or pre-app Old / Existing Dues without altering monthly expenses.'
              : mode === 'payables'
                ? 'Track money you have borrowed and record partial repayments from Cash, bKash, or Savings.'
                : 'Contacts automatically move here once their outstanding balance reaches ৳0.'}
          </p>
          {mode !== 'settled' ? (
            <button
              type="button"
              onClick={() => {
                setCreateDirection(mode === 'receivables' ? 'receivable' : 'payable');
              }}
              className="mt-4 h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              {mode === 'receivables' ? 'Add First Receivable' : 'Add First Payable'}
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map((item) => {
            const count = entryCountByContact.get(item.contactId) ?? 0;
            const isHighlighted = focusContactId === item.contactId;

            return (
              <li
                key={item.contactId}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-[var(--surface-elevated)] px-4 py-3.5 transition-colors ${
                  isHighlighted
                    ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {item.name}
                    </span>
                    {mode === 'settled' ? (
                      <span className="rounded-md bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                        {item.direction === 'receivable' ? 'Receivable' : 'Payable'} · Settled
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                    {count} entr{count === 1 ? 'y' : 'ies'}
                    {item.dueDate !== null ? ` · Due ${item.dueDate}` : ''}
                  </p>
                </div>

                <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
                  <MoneyAmount
                    paisa={item.outstandingPaisa}
                    className={`text-sm font-semibold ${
                      mode === 'settled'
                        ? 'text-[var(--text-muted)]'
                        : item.direction === 'receivable'
                          ? 'text-[var(--status-emerald-fg)]'
                          : 'text-[var(--status-rose-fg)]'
                    }`}
                  />

                  <div className="flex items-center gap-1.5">
                    {mode !== 'settled' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setRepayTargetId(item.contactId);
                          }}
                          className="h-9 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
                        >
                          {item.direction === 'receivable' ? 'Receive Payment' : 'Pay Back'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddMoreTargetId(item.contactId);
                          }}
                          className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                        >
                          + Add More
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setAddMoreTargetId(item.contactId);
                        }}
                        className="h-9 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                      >
                        Resume
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedContactId(item.contactId);
                      }}
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      Ledger
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {createDirection !== null ? (
        <CreateContactWithDebtDrawer
          direction={createDirection}
          wallets={snapshot.wallets}
          onClose={() => {
            setCreateDirection(null);
          }}
        />
      ) : null}

      {activeDetailContact !== undefined ? (
        <ContactDetailDrawer
          contact={activeDetailContact}
          outstandingPaisa={activeDetailBalance}
          entries={snapshot.debtEntries}
          wallets={snapshot.wallets}
          {...(focusDebtEntryId !== undefined ? { focusDebtEntryId } : {})}
          {...(onSearchHistoryForContact !== undefined
            ? { onSearchHistory: onSearchHistoryForContact }
            : {})}
          onClose={() => {
            setSelectedContactId(null);
            onClearFocus?.();
          }}
        />
      ) : null}

      {repayContact !== undefined ? (
        <RepayDebtDrawer
          contact={repayContact}
          outstandingPaisa={repayBalance}
          wallets={snapshot.wallets}
          onClose={() => {
            setRepayTargetId(null);
          }}
        />
      ) : null}

      {addMoreContact !== undefined ? (
        <AddDebtMovementDrawer
          contact={addMoreContact}
          wallets={snapshot.wallets}
          onClose={() => {
            setAddMoreTargetId(null);
          }}
        />
      ) : null}
    </div>
  );
}
