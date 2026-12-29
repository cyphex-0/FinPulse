import { useMemo, useState } from 'react';
import type { Paisa } from '../../../shared/money';
import type { Contact, DebtEntry, Wallet } from '../../../shared/schema';
import { DrawerFrame } from '../../components/DrawerFrame';
import { ExternalLinkIcon, PencilIcon, PlusIcon, TrashIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useUndoToast } from '../transactions/undo-toast-context';
import {
  restoreDeletedDebtEntry,
  softDeleteDebtEntryWithCascade,
  updateContact,
} from './debt-service';
import { AddDebtMovementDrawer, EditDebtEntryDrawer, RepayDebtDrawer } from './DebtDrawers';

function formatEventLabel(direction: Contact['direction'], eventType: DebtEntry['eventType']) {
  if (eventType === 'repayment') {
    return direction === 'receivable' ? 'Repayment Received' : 'Repayment Paid';
  }
  if (eventType === 'old_existing_due') {
    return 'Old / Existing Due';
  }
  return direction === 'receivable' ? 'Lent from Wallet' : 'Borrowed to Wallet';
}

export function ContactDetailDrawer({
  contact,
  outstandingPaisa,
  entries,
  wallets,
  focusDebtEntryId,
  onSearchHistory,
  onClose,
}: {
  contact: Contact;
  outstandingPaisa: Paisa;
  entries: readonly DebtEntry[];
  wallets: readonly Wallet[];
  focusDebtEntryId?: string | null;
  onSearchHistory?: (contactName: string) => void;
  onClose: () => void;
}) {
  const { showUndoToast } = useUndoToast();
  const [editingProfile, setEditingProfile] = useState(false);
  const [nameDraft, setNameDraft] = useState(contact.name);
  const [dueDateDraft, setDueDateDraft] = useState(contact.dueDate ?? '');
  const [noteDraft, setNoteDraft] = useState(contact.note ?? '');
  const [profileBusy, setProfileBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [repayOpen, setRepayOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);

  const walletById = useMemo(
    () => new Map(wallets.filter((w) => w.deletedAt === null).map((w) => [w.id, w])),
    [wallets],
  );

  const chronological = useMemo(
    () =>
      entries
        .filter((e) => e.deletedAt === null && e.contactId === contact.id)
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            b.createdAt.localeCompare(a.createdAt) ||
            b.id.localeCompare(a.id),
        ),
    [entries, contact.id],
  );

  const editingEntry =
    editingEntryId !== null ? chronological.find((e) => e.id === editingEntryId) : undefined;

  const handleSaveProfile = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProfileBusy(true);
    setError(null);
    void updateContact(getDefaultSyncOutbox(), getAppDb(), contact.id, {
      name: nameDraft,
      dueDate: dueDateDraft.length > 0 ? dueDateDraft : null,
      note: noteDraft || null,
    })
      .then(() => {
        setEditingProfile(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to update contact.');
      })
      .finally(() => {
        setProfileBusy(false);
      });
  };

  const handleDeleteEntry = (entryId: string) => {
    setError(null);
    void softDeleteDebtEntryWithCascade(getDefaultSyncOutbox(), getAppDb(), entryId)
      .then((payload) => {
        if (payload !== null) {
          showUndoToast({
            message: payload.label,
            onUndo: async () => {
              await restoreDeletedDebtEntry(getDefaultSyncOutbox(), getAppDb(), payload);
            },
          });
        }
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to delete entry.');
      });
  };

  return (
    <>
      <DrawerFrame
        open
        onClose={onClose}
        title={contact.name}
        description={
          contact.direction === 'receivable'
            ? 'Receivable ledger (“Owed to Me”).'
            : 'Payable ledger (“I Owe”).'
        }
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            {onSearchHistory !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSearchHistory(contact.name);
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                <ExternalLinkIcon className="h-3.5 w-3.5" />
                <span>View in History</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              Close
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Balance Summary & Quick Actions */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs text-[var(--text-muted)]">
                  {outstandingPaisa === 0
                    ? 'Settled Balance'
                    : contact.direction === 'receivable'
                      ? 'Owed to You'
                      : 'You Owe'}
                </p>
                <MoneyAmount
                  paisa={outstandingPaisa}
                  as="div"
                  className={`mt-1 text-2xl font-semibold tracking-tight ${
                    outstandingPaisa === 0
                      ? 'text-[var(--text-muted)]'
                      : contact.direction === 'receivable'
                        ? 'text-[var(--status-emerald-fg)]'
                        : 'text-[var(--status-rose-fg)]'
                  }`}
                />
                {contact.dueDate !== null ? (
                  <p className="mt-1 text-xs text-[var(--text-muted)] tabular-nums">
                    Due {contact.dueDate}
                  </p>
                ) : null}
                {contact.note !== null ? (
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{contact.note}</p>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => {
                  setNameDraft(contact.name);
                  setDueDateDraft(contact.dueDate ?? '');
                  setNoteDraft(contact.note ?? '');
                  setEditingProfile((prev) => !prev);
                }}
                aria-label="Edit contact details"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <PencilIcon className="h-3.5 w-3.5" />
                <span>{editingProfile ? 'Cancel' : 'Edit'}</span>
              </button>
            </div>

            {editingProfile ? (
              <form
                onSubmit={handleSaveProfile}
                className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-3"
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="contact-edit-name"
                      className="block text-[11px] font-medium text-[var(--text-secondary)]"
                    >
                      Name
                    </label>
                    <input
                      id="contact-edit-name"
                      name="name"
                      type="text"
                      autoComplete="off"
                      required
                      value={nameDraft}
                      onChange={(event) => {
                        setNameDraft(event.target.value);
                      }}
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="contact-edit-due"
                      className="block text-[11px] font-medium text-[var(--text-secondary)]"
                    >
                      Due Date (optional)
                    </label>
                    <input
                      id="contact-edit-due"
                      name="dueDate"
                      type="date"
                      value={dueDateDraft}
                      onChange={(event) => {
                        setDueDateDraft(event.target.value);
                      }}
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="contact-edit-note"
                    className="block text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    Note (optional)
                  </label>
                  <input
                    id="contact-edit-note"
                    name="note"
                    type="text"
                    autoComplete="off"
                    value={noteDraft}
                    onChange={(event) => {
                      setNoteDraft(event.target.value);
                    }}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={profileBusy}
                    className="h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {profileBusy ? 'Saving…' : 'Save Contact'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-4 flex flex-wrap gap-2">
                {outstandingPaisa > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRepayOpen(true);
                    }}
                    className="inline-flex h-9 items-center rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    {contact.direction === 'receivable' ? 'Receive Payment' : 'Pay Back'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen(true);
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  <span>
                    {outstandingPaisa === 0
                      ? contact.direction === 'receivable'
                        ? 'Resume Lending'
                        : 'Resume Borrowing'
                      : contact.direction === 'receivable'
                        ? 'Add Lending'
                        : 'Add Borrowing'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {error !== null ? (
            <p
              role="alert"
              className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
            >
              {error}
            </p>
          ) : null}

          {/* Chronological Ledger */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Chronological Ledger
              </h3>
              <span className="text-xs text-[var(--text-muted)] tabular-nums">
                {chronological.length} entr{chronological.length === 1 ? 'y' : 'ies'}
              </span>
            </div>

            {chronological.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                No entries recorded for this contact yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                {chronological.map((entry) => {
                  const wallet =
                    entry.walletId !== null ? walletById.get(entry.walletId) : undefined;
                  const isHighlighted = focusDebtEntryId === entry.id;
                  const isRepayment = entry.eventType === 'repayment';
                  return (
                    <li
                      key={entry.id}
                      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                        isHighlighted ? 'bg-[var(--accent-soft)]/50' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {formatEventLabel(contact.direction, entry.eventType)}
                          </span>
                          {entry.eventType === 'old_existing_due' ? (
                            <span className="rounded bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                              No wallet change
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          <span className="tabular-nums">{entry.date}</span>
                          {wallet !== undefined ? ` · ${wallet.name}` : ''}
                          {entry.note !== null ? ` · ${entry.note}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <MoneyAmount
                          paisa={entry.amountPaisa}
                          className={`text-sm font-semibold ${
                            isRepayment
                              ? 'text-[var(--status-emerald-fg)]'
                              : 'text-[var(--text-primary)]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEntryId(entry.id);
                          }}
                          aria-label={`Edit ${formatEventLabel(contact.direction, entry.eventType)} on ${entry.date}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                        >
                          <PencilIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleDeleteEntry(entry.id);
                          }}
                          aria-label={`Delete ${formatEventLabel(contact.direction, entry.eventType)} on ${entry.date}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </DrawerFrame>

      {addOpen ? (
        <AddDebtMovementDrawer
          contact={contact}
          wallets={wallets}
          onClose={() => {
            setAddOpen(false);
          }}
        />
      ) : null}

      {repayOpen ? (
        <RepayDebtDrawer
          contact={contact}
          outstandingPaisa={outstandingPaisa}
          wallets={wallets}
          onClose={() => {
            setRepayOpen(false);
          }}
        />
      ) : null}

      {editingEntry !== undefined ? (
        <EditDebtEntryDrawer
          contact={contact}
          entry={editingEntry}
          wallets={wallets}
          onClose={() => {
            setEditingEntryId(null);
          }}
        />
      ) : null}
    </>
  );
}
