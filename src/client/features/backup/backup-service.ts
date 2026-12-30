import { z } from 'zod';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import {
  buildBackupEnvelope,
  buildBackupPreview,
  parseBackupEnvelope,
  verifyAndDecodeBackup,
  type BackupEnvelope,
  type BackupPreviewSummary,
  type BuildBackupEnvelopeOptions,
} from '../../../shared/backup';
import type { LocalDate } from '../../../shared/calendar';
import { SCHEMA_VERSION, SYNC_ENTITY_ORDER } from '../../../shared/constants';
import { syncedSnapshotV1Schema, type SyncedSnapshotV1 } from '../../../shared/schema';
import { normalizeUtcIso } from '../../../shared/sync';
import type { FinPulseDatabase } from '../../db';
import { LOCAL_STATE_KEYS, readLocalState, writeLocalState } from '../../storage/local-state';
import {
  getDexieTable,
  type SyncMergeSnapshotResult,
  type SyncOutbox,
  type SyncReplaceSnapshotResult,
  type SyncTableMergeStats,
} from '../../sync/outbox';
import { buildTransactionsCsv, type BuildCsvOptions } from '../history/csv-export';
import {
  buildHistorySearchIndex,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
} from '../history/history-filter';

export interface ExportBackupJsonResult {
  envelope: BackupEnvelope;
  json: string;
  filename: string;
  preview: BackupPreviewSummary;
}

export type InspectBackupResult =
  | { status: 'needs_passphrase'; envelope: BackupEnvelope }
  | {
      status: 'ready';
      envelope: BackupEnvelope;
      snapshot: SyncedSnapshotV1;
      preview: BackupPreviewSummary;
    };

export type BackupTableMergeStats = SyncTableMergeStats;
export type BackupMergeResult = SyncMergeSnapshotResult;
export type BackupReplaceResult = SyncReplaceSnapshotResult;

const backupTimestampListeners = new Set<(iso: string | null) => void>();

export function subscribeToLocalBackupTimestamp(
  listener: (iso: string | null) => void,
): () => void {
  backupTimestampListeners.add(listener);
  return () => {
    backupTimestampListeners.delete(listener);
  };
}

export async function readLastLocalBackupAt(db: FinPulseDatabase): Promise<string | null> {
  return readLocalState(LOCAL_STATE_KEYS.lastLocalBackupAt, z.string().min(1), db);
}

export async function recordLocalBackupCompletedAt(
  db: FinPulseDatabase,
  isoUtc: string = new Date().toISOString(),
): Promise<string> {
  const normalized = normalizeUtcIso(isoUtc);
  await writeLocalState(LOCAL_STATE_KEYS.lastLocalBackupAt, normalized, db);
  for (const listener of backupTimestampListeners) {
    listener(normalized);
  }
  return normalized;
}

export function makeBackupFilename(encrypted: boolean, localDate: LocalDate): string {
  return encrypted
    ? `finpulse-backup-encrypted-${localDate}.json`
    : `finpulse-backup-${localDate}.json`;
}

export function makeFullCsvFilename(localDate: LocalDate): string {
  return `finpulse-full-ledger-${localDate}.csv`;
}

/**
 * Reads all 14 synced Dexie tables in a single read-only transaction and sanitizes
 * strictly through `syncedSnapshotV1Schema` (NEVER reads `localState` or secrets).
 */
export async function exportSnapshotFromDb(db: FinPulseDatabase): Promise<SyncedSnapshotV1> {
  const syncedTables = SYNC_ENTITY_ORDER.map((name) => getDexieTable(db, name));
  const raw = await db.transaction('r', syncedTables, async () => {
    const entries: Record<string, unknown[]> = {};
    for (const entity of SYNC_ENTITY_ORDER) {
      entries[entity] = await getDexieTable(db, entity).toArray();
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      ...entries,
    };
  });
  return syncedSnapshotV1Schema.parse(raw);
}

/**
 * Builds a complete, checksummed, optionally passphrase-encrypted Layer 3 backup JSON.
 * Does NOT update `lastLocalBackupAt` until the caller confirms the download/upload
 * completed (call `recordLocalBackupCompletedAt`).
 */
export async function exportBackupJson(
  db: FinPulseDatabase,
  options: BuildBackupEnvelopeOptions & { localDate?: LocalDate },
): Promise<ExportBackupJsonResult> {
  const snapshot = await exportSnapshotFromDb(db);
  const envelope = await buildBackupEnvelope(snapshot, options);
  const localDate = options.localDate ?? envelope.exportedAt.slice(0, 10);
  const preview = buildBackupPreview(envelope, snapshot);
  return {
    envelope,
    json: JSON.stringify(envelope, null, 2),
    filename: makeBackupFilename(envelope.encrypted, localDate),
    preview,
  };
}

/**
 * Validates file size (<= 25 MB), format header, schemaVersion, optional decryption,
 * canonical SHA-256 checksum, and intra-snapshot invariants BEFORE any Dexie write.
 */
export async function inspectBackupFile(
  rawText: string,
  passphrase?: string,
): Promise<InspectBackupResult> {
  const envelope = parseBackupEnvelope(rawText);
  if (envelope.encrypted && (passphrase === undefined || passphrase.length === 0)) {
    return { status: 'needs_passphrase', envelope };
  }
  const decoded = await verifyAndDecodeBackup(
    envelope,
    passphrase !== undefined ? { passphrase } : undefined,
  );
  return {
    status: 'ready',
    envelope: decoded.envelope,
    snapshot: decoded.snapshot,
    preview: decoded.preview,
  };
}

/**
 * Idempotent Last-Write-Wins Merge routed strictly through `SyncOutbox`.
 */
export function importBackupMerge(
  outbox: SyncOutbox,
  _db: FinPulseDatabase,
  rawSnapshot: SyncedSnapshotV1,
): Promise<BackupMergeResult> {
  return outbox.mergeSyncedSnapshot(rawSnapshot);
}

/**
 * Atomic Full Replace routed strictly through `SyncOutbox`.
 */
export function importBackupFullReplace(
  outbox: SyncOutbox,
  _db: FinPulseDatabase,
  rawSnapshot: SyncedSnapshotV1,
): Promise<BackupReplaceResult> {
  return outbox.replaceSyncedSnapshot(rawSnapshot);
}

/**
 * Builds a complete, unmasked, UTF-8 BOM-prefixed Full Ledger CSV across ALL non-deleted
 * transactions (including split details and formula-injection escaping on text fields only),
 * reusing Phase 6's CSV generator verbatim.
 */
export function buildFullLedgerCsv(
  snapshot: SyncedSnapshotV1,
  options?: BuildCsvOptions & { todayLocalDate?: LocalDate },
): string {
  const accountingSnapshot: AccountingSnapshot = {
    wallets: snapshot.wallets,
    categories: snapshot.categories,
    transactions: snapshot.transactions,
    transactionSplits: snapshot.transactionSplits,
    recurringRules: snapshot.recurringRules,
    recurringOccurrences: snapshot.recurringOccurrences,
    tuitionStudents: snapshot.tuitionStudents,
    contacts: snapshot.contacts,
    debtEntries: snapshot.debtEntries,
    monthlyGoals: snapshot.monthlyGoals,
    savingsGoals: snapshot.savingsGoals,
    categoryReallocations: snapshot.categoryReallocations,
  };
  const index = buildHistorySearchIndex(accountingSnapshot);
  const filters = {
    ...createDefaultHistoryFilters(),
    dateRange: 'all' as const,
  };
  // `dateRange: 'all'` ignores month/today bounds; derive a clean anchor from snapshot dates if present.
  const latestDate =
    options?.todayLocalDate ??
    snapshot.transactions.reduce<LocalDate>(
      (max, tx) => (tx.date > max ? tx.date : max),
      '2026-01-01',
    );
  const { groups } = filterAndGroupTransactions(index, filters, latestDate.slice(0, 7), latestDate);
  return buildTransactionsCsv(groups, index, options);
}
