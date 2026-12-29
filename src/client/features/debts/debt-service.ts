import type { ContactDebtBalance } from '../../../shared/accounting/types';
import { isValidLocalDate, type LocalDate } from '../../../shared/calendar';
import { DEFAULT_NECESSITY } from '../../../shared/constants';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import type { Contact, DebtEntry, Transaction, Wallet } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp, SyncedRecordRef } from '../../sync/outbox';
import type { UndoDeletePayload } from '../transactions/transaction-hooks';
import { restoreDeletedTransaction } from '../transactions/transaction-service';
import {
  assertDebtInvariant,
  computeDebtMovementAmountPaisa,
  computeLiveContactBalances,
} from './debt-invariants';

export interface PartitionedContacts {
  receivables: ContactDebtBalance[];
  payables: ContactDebtBalance[];
  settled: ContactDebtBalance[];
}

export interface CreateContactWithInitialDebtInput {
  contactId?: string;
  debtEntryId?: string;
  transactionId?: string;
  name: string;
  direction: Contact['direction'];
  dueDate?: LocalDate | null;
  contactNote?: string | null;
  eventType: 'new_with_wallet' | 'old_existing_due';
  amountPaisa: Paisa;
  date: LocalDate;
  walletId?: string | null;
  note?: string | null;
}

export interface UpdateContactPatch {
  name?: string;
  dueDate?: LocalDate | null;
  note?: string | null;
}

export interface AddDebtEntryInput {
  debtEntryId?: string;
  transactionId?: string;
  contactId: string;
  eventType: DebtEntry['eventType'];
  amountPaisa: Paisa;
  date: LocalDate;
  walletId?: string | null;
  note?: string | null;
}

export interface UpdateDebtEntryPatch {
  amountPaisa?: Paisa;
  date?: LocalDate;
  walletId?: string | null;
  note?: string | null;
}

export interface DebtMutationResult {
  contact: Contact;
  debtEntry: DebtEntry;
  linkedTransaction: Transaction | null;
}

function normalizeContactName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Contact name cannot be empty.');
  }
  if (trimmed.length > 120) {
    throw new Error('Contact name must be 120 characters or fewer.');
  }
  return trimmed;
}

function cleanNote(note: string | null | undefined): string | null {
  if (note === undefined || note === null) {
    return null;
  }
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeDate(date: LocalDate): LocalDate {
  if (!isValidLocalDate(date)) {
    throw new Error('Date must be a valid YYYY-MM-DD date.');
  }
  return date;
}

function normalizeOptionalDueDate(dueDate: LocalDate | null | undefined): LocalDate | null {
  if (dueDate === undefined || dueDate === null || dueDate.trim().length === 0) {
    return null;
  }
  if (!isValidLocalDate(dueDate)) {
    throw new Error('Due date must be a valid YYYY-MM-DD date.');
  }
  return dueDate;
}

function validateWalletForDebtEvent(
  wallet: Wallet | undefined,
  eventType: DebtEntry['eventType'],
): Wallet | null {
  if (eventType === 'old_existing_due') {
    return null;
  }
  if (wallet === undefined || wallet.deletedAt !== null) {
    throw new Error('Select an active wallet for this entry.');
  }
  if (eventType === 'new_with_wallet' && !wallet.isOnBudget) {
    throw new Error(
      'New lending/borrowing must use an On-Budget wallet so Off-Budget wealth flows stay exact. Transfer from Savings/Investments to an On-Budget wallet first.',
    );
  }
  return wallet;
}

/**
 * Partitions all active contacts into Receivables, Payables, and Settled Archive (`৳0`)
 * strictly using Phase 3's `computeNetWorth` (all-time live outstanding balances).
 */
export function partitionContactsByStatus(
  contacts: readonly Contact[],
  debtEntries: readonly DebtEntry[],
): PartitionedContacts {
  const balances = computeLiveContactBalances(contacts, debtEntries);
  const receivables: ContactDebtBalance[] = [];
  const payables: ContactDebtBalance[] = [];
  const settled: ContactDebtBalance[] = [];

  for (const row of balances) {
    if (row.isSettled) {
      settled.push(row);
    } else if (row.direction === 'receivable') {
      receivables.push(row);
    } else {
      payables.push(row);
    }
  }

  const byDueThenName = (a: ContactDebtBalance, b: ContactDebtBalance) => {
    if (a.dueDate !== null && b.dueDate !== null && a.dueDate !== b.dueDate) {
      return a.dueDate < b.dueDate ? -1 : 1;
    }
    if (a.dueDate !== null && b.dueDate === null) return -1;
    if (a.dueDate === null && b.dueDate !== null) return 1;
    return a.name.localeCompare(b.name);
  };

  receivables.sort(byDueThenName);
  payables.sort(byDueThenName);
  settled.sort((a, b) => a.name.localeCompare(b.name));

  return { receivables, payables, settled };
}

function buildLinkedDebtTransaction(params: {
  id: string;
  contact: Contact;
  debtEntryId: string;
  eventType: 'new_with_wallet' | 'repayment';
  amountPaisa: Paisa;
  date: LocalDate;
  walletId: string;
  note: string | null;
  occurredAt: string;
  existing?: Transaction;
}): Transaction {
  const signedAmount = computeDebtMovementAmountPaisa(
    params.contact.direction,
    params.eventType,
    params.amountPaisa,
  );
  return {
    id: params.id,
    createdAt: params.existing?.createdAt ?? params.occurredAt,
    updatedAt: params.existing?.updatedAt ?? params.occurredAt,
    deletedAt: null,
    deviceId: params.existing?.deviceId ?? 'local',
    syncSeq: params.existing?.syncSeq ?? 0,
    kind: 'debt_movement',
    date: params.date,
    occurredAt: params.existing?.occurredAt ?? params.occurredAt,
    totalAmountPaisa: signedAmount,
    walletId: params.walletId,
    targetWalletId: null,
    linkedParentTransactionId: null,
    subCategoryId: null,
    isSplit: false,
    necessity: DEFAULT_NECESSITY,
    tags: params.existing?.tags ?? [],
    note: params.note,
    tuitionStudentId: null,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: params.debtEntryId,
  };
}

export async function createContactWithInitialDebt(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateContactWithInitialDebtInput,
): Promise<DebtMutationResult> {
  const name = normalizeContactName(input.name);
  const dueDate = normalizeOptionalDueDate(input.dueDate);
  const date = normalizeDate(input.date);
  const amountPaisa = assertSafePaisa(input.amountPaisa, 'Amount');
  if (amountPaisa <= 0) {
    throw new Error('Amount must be greater than 0.');
  }

  let wallet: Wallet | null = null;
  if (input.eventType === 'new_with_wallet') {
    if (input.walletId === undefined || input.walletId === null || input.walletId.length === 0) {
      throw new Error('Select an On-Budget wallet for this entry.');
    }
    wallet = validateWalletForDebtEvent(await db.wallets.get(input.walletId), input.eventType);
  }

  const nowIso = new Date().toISOString();
  const contactId = input.contactId ?? crypto.randomUUID();
  const debtEntryId = input.debtEntryId ?? crypto.randomUUID();
  const entryNote = cleanNote(input.note);

  const contactDraft: Contact = {
    id: contactId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    deviceId: 'local',
    syncSeq: 0,
    name,
    direction: input.direction,
    dueDate,
    note: cleanNote(input.contactNote),
    isArchived: false,
  };

  let txDraft: Transaction | null = null;
  if (input.eventType === 'new_with_wallet' && wallet !== null) {
    const txId = input.transactionId ?? crypto.randomUUID();
    txDraft = buildLinkedDebtTransaction({
      id: txId,
      contact: contactDraft,
      debtEntryId,
      eventType: 'new_with_wallet',
      amountPaisa,
      date,
      walletId: wallet.id,
      note: entryNote,
      occurredAt: nowIso,
    });
  }

  const debtEntryDraft: DebtEntry = {
    id: debtEntryId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    deviceId: 'local',
    syncSeq: 0,
    contactId,
    eventType: input.eventType,
    amountPaisa,
    date,
    walletId: wallet?.id ?? null,
    linkedTransactionId: txDraft?.id ?? null,
    // Always null so PRD L157 global Settings toggle dynamically applies.
    countsTowardMonthlySavings: null,
    note: entryNote,
  };

  // Strict topological FK order: contacts (#4) -> transactions (#9) -> debtEntries (#13)
  const ops: SyncedBatchWriteOp[] = [{ table: 'contacts', record: contactDraft }];
  if (txDraft !== null) {
    ops.push({ table: 'transactions', record: txDraft });
  }
  ops.push({ table: 'debtEntries', record: debtEntryDraft });

  const written = await outbox.putSyncedRecordsBatch(ops);
  const savedContact = written.find((w) => w.table === 'contacts')?.record as Contact;
  const savedDebt = written.find((w) => w.table === 'debtEntries')?.record as DebtEntry;
  const savedTx = written.find((w) => w.table === 'transactions')?.record ?? null;

  return { contact: savedContact, debtEntry: savedDebt, linkedTransaction: savedTx };
}

export async function updateContact(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  contactId: string,
  patch: UpdateContactPatch,
): Promise<Contact> {
  const existing = await db.contacts.get(contactId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Contact not found.');
  }
  const name = patch.name !== undefined ? normalizeContactName(patch.name) : existing.name;
  const dueDate =
    patch.dueDate !== undefined ? normalizeOptionalDueDate(patch.dueDate) : existing.dueDate;
  const note = patch.note !== undefined ? cleanNote(patch.note) : existing.note;

  return outbox.putSyncedRecord('contacts', {
    ...existing,
    name,
    dueDate,
    note,
  });
}

export async function addDebtEntry(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: AddDebtEntryInput,
): Promise<DebtMutationResult> {
  const contact = await db.contacts.get(input.contactId);
  if (contact === undefined || contact.deletedAt !== null) {
    throw new Error('Contact not found.');
  }
  const date = normalizeDate(input.date);
  const amountPaisa = assertSafePaisa(input.amountPaisa, 'Amount');
  if (amountPaisa <= 0) {
    throw new Error('Amount must be greater than 0.');
  }

  let wallet: Wallet | null = null;
  if (input.eventType !== 'old_existing_due') {
    if (input.walletId === undefined || input.walletId === null || input.walletId.length === 0) {
      throw new Error(
        input.eventType === 'repayment'
          ? 'Select a destination/source wallet for this repayment.'
          : 'Select an On-Budget wallet for this entry.',
      );
    }
    wallet = validateWalletForDebtEvent(await db.wallets.get(input.walletId), input.eventType);
  }

  const nowIso = new Date().toISOString();
  const debtEntryId = input.debtEntryId ?? crypto.randomUUID();
  const entryNote = cleanNote(input.note);

  const existingEntries = await db.debtEntries.where('contactId').equals(contact.id).toArray();
  const debtEntryDraft: DebtEntry = {
    id: debtEntryId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    deviceId: 'local',
    syncSeq: 0,
    contactId: contact.id,
    eventType: input.eventType,
    amountPaisa,
    date,
    walletId: wallet?.id ?? null,
    linkedTransactionId: null,
    // Always null so PRD L157 global Settings toggle dynamically applies.
    countsTowardMonthlySavings: null,
    note: entryNote,
  };

  assertDebtInvariant(contact, existingEntries, { mode: 'add', entry: debtEntryDraft });

  let txDraft: Transaction | null = null;
  if (input.eventType !== 'old_existing_due' && wallet !== null) {
    const txId = input.transactionId ?? crypto.randomUUID();
    txDraft = buildLinkedDebtTransaction({
      id: txId,
      contact,
      debtEntryId,
      eventType: input.eventType,
      amountPaisa,
      date,
      walletId: wallet.id,
      note: entryNote,
      occurredAt: nowIso,
    });
    debtEntryDraft.linkedTransactionId = txId;
  }

  // Topological FK order: transactions (#9) before debtEntries (#13)
  const ops: SyncedBatchWriteOp[] = [];
  if (txDraft !== null) {
    ops.push({ table: 'transactions', record: txDraft });
  }
  ops.push({ table: 'debtEntries', record: debtEntryDraft });

  const written = await outbox.putSyncedRecordsBatch(ops);
  const savedDebt = written.find((w) => w.table === 'debtEntries')?.record as DebtEntry;
  const savedTx = written.find((w) => w.table === 'transactions')?.record ?? null;

  return { contact, debtEntry: savedDebt, linkedTransaction: savedTx };
}

export async function updateDebtEntryWithCascade(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  entryId: string,
  patch: UpdateDebtEntryPatch,
): Promise<DebtMutationResult> {
  const existing = await db.debtEntries.get(entryId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Debt entry not found.');
  }
  const contact = await db.contacts.get(existing.contactId);
  if (contact === undefined || contact.deletedAt !== null) {
    throw new Error('Contact not found.');
  }

  const nextAmount =
    patch.amountPaisa !== undefined
      ? assertSafePaisa(patch.amountPaisa, 'Amount')
      : existing.amountPaisa;
  if (nextAmount <= 0) {
    throw new Error('Amount must be greater than 0.');
  }
  const nextDate = patch.date !== undefined ? normalizeDate(patch.date) : existing.date;
  const nextNote = patch.note !== undefined ? cleanNote(patch.note) : existing.note;

  const isOldDue = existing.eventType === 'old_existing_due';
  let nextWalletId: string | null = null;
  if (!isOldDue) {
    const requestedWalletId = patch.walletId ?? existing.walletId;
    if (requestedWalletId === null || requestedWalletId.length === 0) {
      throw new Error('Select a wallet for this debt entry.');
    }
    const wallet = await db.wallets.get(requestedWalletId);
    validateWalletForDebtEvent(wallet, existing.eventType);
    nextWalletId = requestedWalletId;
  }

  const contactEntries = await db.debtEntries.where('contactId').equals(contact.id).toArray();
  const updatedDebt: DebtEntry = {
    ...existing,
    amountPaisa: nextAmount,
    date: nextDate,
    walletId: nextWalletId,
    linkedTransactionId: isOldDue ? null : existing.linkedTransactionId,
    note: nextNote,
  };

  assertDebtInvariant(contact, contactEntries, { mode: 'replace', entry: updatedDebt });

  const ops: SyncedBatchWriteOp[] = [];
  if (!isOldDue && existing.eventType !== 'old_existing_due' && nextWalletId !== null) {
    const existingTx =
      existing.linkedTransactionId !== null
        ? await db.transactions.get(existing.linkedTransactionId)
        : undefined;
    const txId = existingTx?.id ?? crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const updatedTx = buildLinkedDebtTransaction({
      id: txId,
      contact,
      debtEntryId: existing.id,
      eventType: existing.eventType,
      amountPaisa: nextAmount,
      date: nextDate,
      walletId: nextWalletId,
      note: nextNote,
      occurredAt: existingTx?.occurredAt ?? nowIso,
      ...(existingTx !== undefined ? { existing: existingTx } : {}),
    });
    updatedDebt.linkedTransactionId = txId;
    ops.push({ table: 'transactions', record: updatedTx });
  }
  ops.push({ table: 'debtEntries', record: updatedDebt });

  const written = await outbox.putSyncedRecordsBatch(ops);
  const savedDebt = written.find((w) => w.table === 'debtEntries')?.record as DebtEntry;
  const savedTx = written.find((w) => w.table === 'transactions')?.record ?? null;

  return { contact, debtEntry: savedDebt, linkedTransaction: savedTx };
}

export async function softDeleteDebtEntryWithCascade(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  entryId: string,
): Promise<UndoDeletePayload | null> {
  const existing = await db.debtEntries.get(entryId);
  if (existing === undefined || existing.deletedAt !== null) {
    return null;
  }
  const contact = await db.contacts.get(existing.contactId);
  if (contact !== undefined && contact.deletedAt === null) {
    const contactEntries = await db.debtEntries.where('contactId').equals(contact.id).toArray();
    assertDebtInvariant(contact, contactEntries, { mode: 'remove', entry: existing });
  }

  const refs: SyncedRecordRef[] = [{ table: 'debtEntries', id: existing.id }];
  if (existing.linkedTransactionId !== null) {
    const linkedTx = await db.transactions.get(existing.linkedTransactionId);
    if (linkedTx !== undefined && linkedTx.deletedAt === null) {
      refs.push({ table: 'transactions', id: linkedTx.id });
    }
  }

  await outbox.softDeleteSyncedRecordsBatch(refs);
  return {
    transactionId: existing.linkedTransactionId ?? existing.id,
    kind: 'debt_movement',
    label:
      existing.eventType === 'repayment'
        ? 'Repayment deleted'
        : existing.eventType === 'old_existing_due'
          ? 'Old/existing due deleted'
          : 'Debt entry deleted',
    restorableRefs: refs,
    hadDebtEntryId: existing.id,
  };
}

/**
 * Atomically restores a soft-deleted debt entry (and its linked `debt_movement`
 * transaction, when present). Re-validates debt invariants first so Undo Toast
 * never pushes a contact's balance negative after a newer repayment.
 */
export async function restoreDeletedDebtEntry(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  payload: UndoDeletePayload,
): Promise<string[]> {
  return restoreDeletedTransaction(outbox, db, payload);
}
