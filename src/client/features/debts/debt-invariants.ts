import { computeNetWorth } from '../../../shared/accounting/ledger-and-balances';
import type { AccountingSnapshot, ContactDebtBalance } from '../../../shared/accounting/types';
import type { LocalDate } from '../../../shared/calendar';
import { formatBdt } from '../../../shared/format';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import type { Contact, DebtEntry } from '../../../shared/schema';

export const ALL_TIME_AS_OF_DATE: LocalDate = '9999-12-31';

function makeDebtSnapshot(
  contacts: readonly Contact[],
  debtEntries: readonly DebtEntry[],
): AccountingSnapshot {
  return {
    wallets: [],
    categories: [],
    transactions: [],
    transactionSplits: [],
    recurringRules: [],
    recurringOccurrences: [],
    tuitionStudents: [],
    contacts,
    debtEntries,
    monthlyGoals: [],
    savingsGoals: [],
    categoryReallocations: [],
  };
}

/**
 * Derives live all-time outstanding debt balances for all active contacts strictly by
 * delegating to Phase 3's `computeNetWorth` (zero duplicated debt math).
 */
export function computeLiveContactBalances(
  contacts: readonly Contact[],
  debtEntries: readonly DebtEntry[],
): readonly ContactDebtBalance[] {
  return computeNetWorth(makeDebtSnapshot(contacts, debtEntries), {
    kind: 'date',
    localDate: ALL_TIME_AS_OF_DATE,
  }).contactBalances;
}

export function getLiveContactBalance(
  contacts: readonly Contact[],
  debtEntries: readonly DebtEntry[],
  contactId: string,
): ContactDebtBalance | undefined {
  return computeLiveContactBalances(contacts, debtEntries).find((c) => c.contactId === contactId);
}

/**
 * Single source of truth for Phase 3's signed `debt_movement` transaction amount contract:
 * - Receivable given (`new_with_wallet`): `-amount` (outflow from wallet)
 * - Receivable repaid (`repayment`): `+amount` (inflow into wallet)
 * - Payable borrowed (`new_with_wallet`): `+amount` (inflow into wallet)
 * - Payable repaid (`repayment`): `-amount` (outflow from wallet)
 */
export function computeDebtMovementAmountPaisa(
  direction: Contact['direction'],
  eventType: 'new_with_wallet' | 'repayment',
  positiveAmountPaisa: Paisa,
): Paisa {
  const safe = assertSafePaisa(positiveAmountPaisa, 'Debt amount');
  if (safe <= 0) {
    throw new Error('Debt amount must be greater than 0.');
  }
  if (direction === 'receivable') {
    return eventType === 'new_with_wallet' ? -safe : safe;
  }
  return eventType === 'new_with_wallet' ? safe : -safe;
}

export interface DebtInvariantCandidate {
  mode: 'add' | 'replace' | 'remove' | 'restore';
  entry: DebtEntry;
}

/**
 * Guarantees a contact's live outstanding balance never drops below `0` across
 * repayment creates, entry edits, loan deletions, and Undo Toast restores.
 * Delegates projection strictly to Phase 3 `computeNetWorth`.
 */
export function assertDebtInvariant(
  contact: Contact,
  allEntriesForContact: readonly DebtEntry[],
  candidate: DebtInvariantCandidate,
): Paisa {
  const activeBefore = allEntriesForContact.filter((e) => e.deletedAt === null);
  const currentOutstanding =
    getLiveContactBalance([contact], activeBefore, contact.id)?.outstandingPaisa ?? 0;

  let projected: DebtEntry[];
  switch (candidate.mode) {
    case 'add':
    case 'restore':
      projected = [
        ...activeBefore.filter((e) => e.id !== candidate.entry.id),
        { ...candidate.entry, deletedAt: null },
      ];
      break;
    case 'replace':
      projected = activeBefore.map((e) =>
        e.id === candidate.entry.id ? { ...candidate.entry, deletedAt: null } : e,
      );
      break;
    case 'remove':
      projected = activeBefore.filter((e) => e.id !== candidate.entry.id);
      break;
  }

  const nextOutstanding =
    getLiveContactBalance([contact], projected, contact.id)?.outstandingPaisa ?? 0;

  if (nextOutstanding < 0) {
    if (candidate.mode === 'add' && candidate.entry.eventType === 'repayment') {
      if (currentOutstanding <= 0) {
        throw new Error(
          `${contact.name} is already settled (${formatBdt(0)}). Add new ${contact.direction === 'receivable' ? 'lending' : 'borrowing'} to resume.`,
        );
      }
      throw new Error(
        `Repayment exceeds the outstanding balance of ${formatBdt(currentOutstanding)} for ${contact.name}. Enter ${formatBdt(currentOutstanding)} or less.`,
      );
    }
    if (candidate.mode === 'restore' && candidate.entry.eventType === 'repayment') {
      throw new Error(
        `Cannot restore this repayment because current outstanding balance for ${contact.name} is ${formatBdt(currentOutstanding)}. Another repayment may have been recorded.`,
      );
    }
    if (candidate.mode === 'replace' && candidate.entry.eventType === 'repayment') {
      const existing = activeBefore.find((e) => e.id === candidate.entry.id);
      const maxAllowed = currentOutstanding + (existing?.amountPaisa ?? 0);
      throw new Error(
        `Repayment exceeds the maximum allowed amount of ${formatBdt(maxAllowed)} for ${contact.name}.`,
      );
    }
    throw new Error(
      `Cannot reduce or delete this entry because recorded repayments for ${contact.name} would exceed the remaining balance. Edit or delete the repayment first.`,
    );
  }

  return nextOutstanding;
}
