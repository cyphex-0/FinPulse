import { isValidLocalDate, type LocalDate } from '../../../shared/calendar';
import { DEFAULT_NECESSITY } from '../../../shared/constants';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import { normalizeTags, type QuickTemplate, type Transaction } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp } from '../../sync/outbox';
import { mergeLifecycleHooks, type TransactionLifecycleHooks } from './transaction-hooks';
import { validateExpenseWallet, type Necessity } from './transaction-service';

export interface CreateQuickTemplateInput {
  id?: string;
  title: string;
  kind: 'expense' | 'income';
  amountPaisa: Paisa;
  subCategoryId: string;
  walletId: string;
  necessity?: Necessity;
  tags?: readonly string[];
  note?: string | null;
  sortOrder?: number;
}

export interface UpdateQuickTemplatePatch {
  title?: string;
  kind?: 'expense' | 'income';
  amountPaisa?: Paisa;
  subCategoryId?: string;
  walletId?: string;
  necessity?: Necessity;
  tags?: readonly string[];
  note?: string | null;
}

export interface FireTemplateOptions {
  date: LocalDate;
  occurredAt?: string;
  transactionId?: string;
  hooks?: TransactionLifecycleHooks;
}

export interface FireTemplateResult {
  template: QuickTemplate;
  transaction: Transaction;
}

function cleanTitle(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Template title cannot be empty.');
  }
  if (trimmed.length > 100) {
    throw new Error('Template title must be 100 characters or fewer.');
  }
  return trimmed;
}

function cleanNote(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function validateTemplateRefs(
  db: FinPulseDatabase,
  kind: 'expense' | 'income',
  walletId: string,
  subCategoryId: string,
): Promise<void> {
  const wallet = await db.wallets.get(walletId);
  if (kind === 'expense') {
    validateExpenseWallet(wallet);
  } else if (!wallet || wallet.deletedAt !== null) {
    throw new Error('Selected wallet is not available.');
  }
  const cat = await db.categories.get(subCategoryId);
  if (!cat || cat.deletedAt !== null || cat.parentId === null) {
    throw new Error('Selected sub-category is not available.');
  }
}

export async function createQuickTemplate(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateQuickTemplateInput,
): Promise<QuickTemplate> {
  const title = cleanTitle(input.title);
  const amountPaisa = assertSafePaisa(input.amountPaisa, 'Template amount');
  if (amountPaisa <= 0) {
    throw new Error('Template amount must be greater than 0.');
  }
  await validateTemplateRefs(db, input.kind, input.walletId, input.subCategoryId);

  let sortOrder = input.sortOrder;
  if (sortOrder === undefined) {
    const existing = (await db.quickTemplates.toArray()).filter((t) => t.deletedAt === null);
    sortOrder = existing.reduce((max, t) => Math.max(max, t.sortOrder), -1) + 1;
  }

  return outbox.putSyncedRecord('quickTemplates', {
    id: input.id ?? crypto.randomUUID(),
    title,
    kind: input.kind,
    amountPaisa,
    subCategoryId: input.subCategoryId,
    walletId: input.walletId,
    necessity: input.necessity ?? DEFAULT_NECESSITY,
    tags: normalizeTags(input.tags ?? []),
    note: cleanNote(input.note),
    sortOrder,
  });
}

export async function updateQuickTemplate(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  templateId: string,
  patch: UpdateQuickTemplatePatch,
): Promise<QuickTemplate> {
  const existing = await db.quickTemplates.get(templateId);
  if (!existing || existing.deletedAt !== null) {
    throw new Error('Template not found.');
  }
  const nextKind = patch.kind ?? existing.kind;
  const nextWalletId = patch.walletId ?? existing.walletId;
  const nextSubCategoryId = patch.subCategoryId ?? existing.subCategoryId;
  const nextAmount =
    patch.amountPaisa !== undefined
      ? assertSafePaisa(patch.amountPaisa, 'Template amount')
      : existing.amountPaisa;
  if (nextAmount <= 0) {
    throw new Error('Template amount must be greater than 0.');
  }
  await validateTemplateRefs(db, nextKind, nextWalletId, nextSubCategoryId);

  return outbox.putSyncedRecord('quickTemplates', {
    ...existing,
    title: patch.title !== undefined ? cleanTitle(patch.title) : existing.title,
    kind: nextKind,
    amountPaisa: nextAmount,
    walletId: nextWalletId,
    subCategoryId: nextSubCategoryId,
    necessity: patch.necessity ?? existing.necessity,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    note: patch.note !== undefined ? cleanNote(patch.note) : existing.note,
  });
}

export async function reorderQuickTemplates(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  orderedIds: readonly string[],
): Promise<void> {
  const existing = (await db.quickTemplates.toArray()).filter((t) => t.deletedAt === null);
  const byId = new Map(existing.map((t) => [t.id, t]));
  const ops: SyncedBatchWriteOp[] = [];
  for (let i = 0; i < orderedIds.length; i += 1) {
    const id = orderedIds[i];
    if (id === undefined) {
      continue;
    }
    const tpl = byId.get(id);
    if (tpl && tpl.sortOrder !== i) {
      ops.push({ table: 'quickTemplates', record: { ...tpl, sortOrder: i } });
    }
  }
  if (ops.length > 0) {
    await outbox.putSyncedRecordsBatch(ops);
  }
}

export async function softDeleteQuickTemplate(
  outbox: SyncOutbox,
  templateId: string,
): Promise<QuickTemplate | null> {
  return outbox.softDeleteSyncedRecord('quickTemplates', templateId);
}

/**
 * 1-tap instant template firing: writes a timestamped transaction directly
 * through the Phase 4 outbox with zero intermediate form/modal.
 */
export async function fireQuickTemplate(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  templateId: string,
  options: FireTemplateOptions,
): Promise<FireTemplateResult> {
  if (!isValidLocalDate(options.date)) {
    throw new Error('Date must be a valid YYYY-MM-DD date.');
  }
  const template = await db.quickTemplates.get(templateId);
  if (!template || template.deletedAt !== null) {
    throw new Error('Template is no longer available.');
  }
  await validateTemplateRefs(db, template.kind, template.walletId, template.subCategoryId);

  const transaction = await outbox.putSyncedRecord('transactions', {
    id: options.transactionId ?? crypto.randomUUID(),
    kind: template.kind,
    date: options.date,
    occurredAt: options.occurredAt ?? new Date().toISOString(),
    totalAmountPaisa: template.amountPaisa,
    walletId: template.walletId,
    targetWalletId: null,
    linkedParentTransactionId: null,
    subCategoryId: template.subCategoryId,
    isSplit: false,
    necessity: template.necessity,
    tags: template.tags,
    note: template.note ?? template.title,
    tuitionStudentId: null,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: null,
  });

  for (const h of mergeLifecycleHooks(options.hooks)) {
    await h.onAfterSave?.({ transaction, splits: [], isNew: true });
  }
  return { template, transaction };
}
