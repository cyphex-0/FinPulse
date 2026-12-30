import { useEffect, useId, useRef, useState } from 'react';
import {
  BACKUP_MAX_FILE_BYTES,
  BackupError,
  type BackupPreviewSummary,
} from '../../../shared/backup';
import { SYNC_ENTITY_ORDER } from '../../../shared/constants';
import type { SyncedSnapshotV1 } from '../../../shared/schema';
import { formatLocalDateDisplay, formatShortDateTime } from '../../components/date-format';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  DatabaseIcon,
  DownloadIcon,
  KeyIcon,
  ShieldIcon,
  UploadIcon,
  XIcon,
} from '../../components/Icons';
import { isTopOverlay, popOverlay, pushOverlay } from '../../components/overlay-stack';
import { usePreferences } from '../../preferences/preferences-context';
import { useShortcut } from '../../shortcuts/shortcuts-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { downloadCsvFile } from '../history/csv-download';
import { downloadJsonFile } from './backup-download';
import {
  buildFullLedgerCsv,
  exportBackupJson,
  exportSnapshotFromDb,
  importBackupFullReplace,
  importBackupMerge,
  inspectBackupFile,
  makeFullCsvFilename,
  readLastLocalBackupAt,
  recordLocalBackupCompletedAt,
  subscribeToLocalBackupTimestamp,
} from './backup-service';
import { DriveBackupSlot, type DriveBackupSlotProps } from './DriveBackupSlot';

const ENTITY_LABELS: Record<(typeof SYNC_ENTITY_ORDER)[number], string> = {
  appPreferences: 'Preferences',
  categories: 'Categories',
  wallets: 'Wallets',
  contacts: 'Contacts',
  tuitionStudents: 'Tuition Students',
  savingsGoals: 'Savings Goals',
  monthlyGoals: 'Monthly Goals',
  recurringRules: 'Recurring Rules',
  transactions: 'Transactions',
  transactionSplits: 'Split Lines',
  quickTemplates: 'Quick Templates',
  recurringOccurrences: 'Bill Occurrences',
  debtEntries: 'Debt Entries',
  categoryReallocations: 'Reallocations',
};

/**
 * Pure import preview summary — displays record counts, date range, and integrity
 * status ONLY (zero monetary values leaked even before Privacy Mask checks).
 */
export function BackupPreviewPanel({ preview }: { preview: BackupPreviewSummary }) {
  const nonZeroEntities = SYNC_ENTITY_ORDER.filter((entity) => {
    const counts = preview.entityCounts[entity];
    return counts.active + counts.deleted > 0;
  });

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--status-emerald-fg)]">
          <CheckCircleIcon className="h-4 w-4 shrink-0" />
          <span>SHA-256 Integrity Verified</span>
        </div>
        <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
          {preview.encrypted ? 'Encrypted (AES-256-GCM)' : 'Unencrypted JSON'} · v
          {String(preview.schemaVersion)}
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-[var(--text-muted)]">Exported</dt>
          <dd className="mt-0.5 font-medium text-[var(--text-primary)] tabular-nums">
            {formatShortDateTime(preview.exportedAt, 'Unknown')}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Total Records</dt>
          <dd className="mt-0.5 font-medium text-[var(--text-primary)] tabular-nums">
            {String(preview.totalRecords)} ({String(preview.activeRecords)} active)
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Transaction Dates</dt>
          <dd className="mt-0.5 font-medium text-[var(--text-primary)] tabular-nums">
            {preview.dateRange.earliestDate !== null && preview.dateRange.latestDate !== null
              ? `${formatLocalDateDisplay(preview.dateRange.earliestDate)} – ${formatLocalDateDisplay(preview.dateRange.latestDate)}`
              : 'No active entries'}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Timezone</dt>
          <dd translate="no" className="mt-0.5 font-medium text-[var(--text-primary)]">
            {preview.timezone}
          </dd>
        </div>
      </dl>

      {nonZeroEntities.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-3">
          {nonZeroEntities.map((entity) => {
            const c = preview.entityCounts[entity];
            return (
              <span
                key={entity}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] tabular-nums"
              >
                {ENTITY_LABELS[entity]}:{' '}
                <strong className="text-[var(--text-primary)]">{String(c.active)}</strong>
                {c.deleted > 0 ? ` (+${String(c.deleted)} trash)` : ''}
              </span>
            );
          })}
        </div>
      ) : null}

      <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
        SHA-256: {preview.sha256Checksum}
      </p>
    </div>
  );
}

export function FullReplaceConfirmModal({
  open,
  preview,
  busy,
  onDownloadSafety,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  preview: BackupPreviewSummary;
  busy: boolean;
  onDownloadSafety: () => Promise<void>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [confirmText, setConfirmText] = useState('');
  const [safetyDone, setSafetyDone] = useState(false);
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [safetyError, setSafetyError] = useState<string | null>(null);
  const titleId = useId();
  const inputId = useId();
  const overlayId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushOverlay(overlayId);
    const frame = window.requestAnimationFrame(() => {
      cancelBtnRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      popOverlay(overlayId);
      prevFocusRef.current?.focus({ preventScroll: true });
      prevFocusRef.current = null;
    };
  }, [open, overlayId]);

  // C5: Route Escape through `KeyboardShortcutsProvider` so PIN Lock hard-block & overlay stack apply.
  useShortcut('Escape', () => {
    if (open && isTopOverlay(overlayId) && !busy) {
      onCancel();
    }
  });

  if (!open) {
    return null;
  }

  return (
    <div
      role="presentation"
      onClick={() => {
        if (!busy) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 px-4"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => {
          event.stopPropagation();
        }}
        className="fp-overlay-scroll fp-popover-shadow max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]">
              <AlertTriangleIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 id={titleId} className="text-base font-semibold text-[var(--text-primary)]">
                {step === 1 ? 'Replace All Local Data?' : 'Final Confirmation Required'}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                Step {String(step)} of 2 — Full Replace swaps all synced tables atomically.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close replace confirmation"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {step === 1 ? (
          <div className="mt-4 space-y-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            <p>
              This will clear every current local transaction, wallet, category, goal, and debt
              entry on this device and replace them with{' '}
              <strong className="text-[var(--text-primary)] tabular-nums">
                {String(preview.totalRecords)} records
              </strong>{' '}
              from this backup. Your local PIN lock, cached sign-in profile, theme, and privacy mask
              stay intact.
            </p>
            <p className="rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3 py-2 text-[var(--status-amber-fg)]">
              Sync note: Imported records are marked dirty and pushed to the cloud. Any extra rows
              already in cloud D1 whose IDs are absent from an older backup are not automatically
              deleted from D1 during push.
            </p>
            <button
              type="button"
              disabled={safetyBusy || busy}
              onClick={() => {
                setSafetyBusy(true);
                setSafetyError(null);
                void onDownloadSafety()
                  .then(() => {
                    setSafetyDone(true);
                  })
                  .catch((err: unknown) => {
                    setSafetyError(
                      err instanceof Error
                        ? err.message
                        : 'Could not save the pre-replace safety backup.',
                    );
                  })
                  .finally(() => {
                    setSafetyBusy(false);
                  });
              }}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              <DownloadIcon className="h-3.5 w-3.5" />
              <span>
                {safetyBusy
                  ? 'Saving Safety Backup…'
                  : safetyDone
                    ? 'Safety Backup Downloaded (Download Again)'
                    : 'Download Pre-Replace Safety Backup'}
              </span>
            </button>
            {safetyError !== null ? (
              <p role="alert" aria-live="polite" className="text-xs text-[var(--status-rose-fg)]">
                {safetyError}
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                ref={cancelBtnRef}
                type="button"
                onClick={onCancel}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep(2);
                }}
                className="h-9 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 dark:bg-rose-500 dark:text-slate-950 dark:hover:bg-rose-400"
              >
                Continue to Final Confirm
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmText === 'REPLACE' && !busy) {
                onConfirm();
              }
            }}
            className="mt-4 space-y-3"
          >
            <div>
              <label
                htmlFor={inputId}
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Type{' '}
                <code translate="no" className="font-mono font-bold text-[var(--status-rose-fg)]">
                  REPLACE
                </code>{' '}
                to confirm replacing all local data
              </label>
              <input
                id={inputId}
                name="replaceConfirm"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={confirmText}
                onChange={(event) => {
                  setConfirmText(event.target.value);
                }}
                placeholder="REPLACE"
                className="mt-1.5 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 font-mono text-sm text-[var(--text-primary)]"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setStep(1);
                }}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={confirmText !== 'REPLACE' || busy}
                className="h-9 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-rose-500 dark:text-slate-950 dark:hover:bg-rose-400"
              >
                {busy ? 'Replacing…' : 'Replace All Local Data'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function BackupsView({ driveSlot }: { driveSlot?: DriveBackupSlotProps['children'] }) {
  const { timeZone, todayLocalDate } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const importGenRef = useRef(0);

  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [encryptEnabled, setEncryptEnabled] = useState(false);
  const [exportPass, setExportPass] = useState('');
  const [exportPassConfirm, setExportPassConfirm] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [csvBusy, setCsvBusy] = useState(false);
  const [csvMsg, setCsvMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [rawImportText, setRawImportText] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [needsPassphrase, setNeedsPassphrase] = useState(false);
  const [importPass, setImportPass] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [importPreview, setImportPreview] = useState<BackupPreviewSummary | null>(null);
  const [importSnapshot, setImportSnapshot] = useState<SyncedSnapshotV1 | null>(null);
  const [importMsg, setImportMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const db = getAppDb();
    void readLastLocalBackupAt(db).then((iso) => {
      if (active) {
        setLastBackupAt(iso);
      }
    });
    const unsubscribe = subscribeToLocalBackupTimestamp((iso) => {
      setLastBackupAt(iso);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const resetImportState = () => {
    importGenRef.current += 1;
    setRawImportText(null);
    setImportFileName(null);
    setNeedsPassphrase(false);
    setImportPass('');
    setImportBusy(false);
    setImportPreview(null);
    setImportSnapshot(null);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = '';
    }
  };

  const handleExportJson = () => {
    if (submittingRef.current || exportBusy) {
      return;
    }
    setExportMsg(null);

    if (encryptEnabled) {
      if (exportPass.length === 0 || exportPass.trim().length === 0) {
        setExportMsg({ kind: 'error', text: 'Enter a non-empty passphrase to encrypt.' });
        return;
      }
      if (exportPass !== exportPassConfirm) {
        setExportMsg({ kind: 'error', text: 'Passphrase entries do not match.' });
        return;
      }
    }

    submittingRef.current = true;
    setExportBusy(true);
    const db = getAppDb();
    const passphrase = encryptEnabled ? exportPass : undefined;

    void exportBackupJson(db, {
      timezone: timeZone,
      localDate: todayLocalDate,
      ...(passphrase !== undefined ? { passphrase } : {}),
    })
      .then(async (res) => {
        downloadJsonFile(res.json, res.filename);
        const savedAt = await recordLocalBackupCompletedAt(db, res.envelope.exportedAt);
        setLastBackupAt(savedAt);
        setExportPass('');
        setExportPassConfirm('');
        setExportMsg({
          kind: 'ok',
          text: `Saved ${res.filename} (${String(res.preview.totalRecords)} records${res.envelope.encrypted ? ', encrypted' : ''}).`,
        });
      })
      .catch((err: unknown) => {
        setExportMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to export backup.',
        });
      })
      .finally(() => {
        submittingRef.current = false;
        setExportBusy(false);
      });
  };

  const handleFilePicked = (file: File | undefined) => {
    resetImportState();
    setImportMsg(null);
    if (file === undefined) {
      return;
    }
    if (file.size > BACKUP_MAX_FILE_BYTES) {
      setImportMsg({
        kind: 'error',
        text: 'Backup file exceeds the 25 MB safety limit and cannot be imported.',
      });
      return;
    }
    const gen = importGenRef.current;
    setImportBusy(true);
    setImportFileName(file.name);
    void file
      .text()
      .then(async (text) => {
        if (importGenRef.current !== gen) {
          return;
        }
        setRawImportText(text);
        const res = await inspectBackupFile(text);
        if (importGenRef.current !== gen) {
          return;
        }
        if (res.status === 'needs_passphrase') {
          setNeedsPassphrase(true);
          return;
        }
        setImportPreview(res.preview);
        setImportSnapshot(res.snapshot);
      })
      .catch((err: unknown) => {
        if (importGenRef.current !== gen) {
          return;
        }
        setRawImportText(null);
        setImportMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to read backup file.',
        });
      })
      .finally(() => {
        if (importGenRef.current === gen) {
          setImportBusy(false);
        }
      });
  };

  const handleUnlockImport = () => {
    if (rawImportText === null || importBusy) {
      return;
    }
    if (importPass.length === 0) {
      setImportMsg({ kind: 'error', text: 'Enter the passphrase used to encrypt this backup.' });
      return;
    }
    const gen = importGenRef.current;
    setImportBusy(true);
    setImportMsg(null);
    const pass = importPass;
    void inspectBackupFile(rawImportText, pass)
      .then((res) => {
        if (importGenRef.current !== gen) {
          return;
        }
        if (res.status === 'ready') {
          setNeedsPassphrase(false);
          setImportPass('');
          setImportPreview(res.preview);
          setImportSnapshot(res.snapshot);
        }
      })
      .catch((err: unknown) => {
        if (importGenRef.current !== gen) {
          return;
        }
        setImportMsg({
          kind: 'error',
          text:
            err instanceof BackupError
              ? err.message
              : err instanceof Error
                ? err.message
                : 'Unable to decrypt backup file.',
        });
      })
      .finally(() => {
        if (importGenRef.current === gen) {
          setImportBusy(false);
        }
      });
  };

  const handleMerge = () => {
    if (importSnapshot === null || importBusy) {
      return;
    }
    setImportBusy(true);
    setImportMsg(null);
    void importBackupMerge(getDefaultSyncOutbox(), getAppDb(), importSnapshot)
      .then((res) => {
        resetImportState();
        setImportMsg({
          kind: 'ok',
          text: `Merge complete — ${String(res.insertedCount)} added, ${String(res.updatedCount)} updated, ${String(res.conflictResolvedCount)} conflicts resolved, ${String(res.skippedCount)} newer/identical local rows preserved. Changes queued for sync.`,
        });
      })
      .catch((err: unknown) => {
        setImportMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Merge failed with no local changes.',
        });
      })
      .finally(() => {
        setImportBusy(false);
      });
  };

  const handleFullReplaceConfirm = () => {
    if (importSnapshot === null || importBusy) {
      return;
    }
    setImportBusy(true);
    setImportMsg(null);
    void importBackupFullReplace(getDefaultSyncOutbox(), getAppDb(), importSnapshot)
      .then((res) => {
        setReplaceModalOpen(false);
        resetImportState();
        setImportMsg({
          kind: 'ok',
          text: `Full Replace complete — ${String(res.replacedTotal)} records restored atomically and queued for cloud push. Your local PIN, profile, and appearance settings stayed untouched.`,
        });
      })
      .catch((err: unknown) => {
        setReplaceModalOpen(false);
        setImportMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Full Replace failed with no local changes.',
        });
      })
      .finally(() => {
        setImportBusy(false);
      });
  };

  const handleDownloadPreReplaceSafety = async () => {
    const db = getAppDb();
    const res = await exportBackupJson(db, {
      timezone: timeZone,
      localDate: todayLocalDate,
    });
    downloadJsonFile(res.json, `safety-before-replace-${todayLocalDate}.json`);
    await recordLocalBackupCompletedAt(db, res.envelope.exportedAt);
  };

  const handleExportFullCsv = () => {
    if (csvBusy) {
      return;
    }
    setCsvBusy(true);
    setCsvMsg(null);
    void exportSnapshotFromDb(getAppDb())
      .then((snapshot) => {
        const csv = buildFullLedgerCsv(snapshot, { timeZone });
        const filename = makeFullCsvFilename(todayLocalDate);
        downloadCsvFile(csv, filename);
        const activeTxCount = snapshot.transactions.filter((t) => t.deletedAt === null).length;
        setCsvMsg({
          kind: 'ok',
          text: `Downloaded ${filename} (${String(activeTxCount)} active transactions, unmasked UTF-8 BOM for Excel).`,
        });
      })
      .catch((err: unknown) => {
        setCsvMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to export CSV.',
        });
      })
      .finally(() => {
        setCsvBusy(false);
      });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          Backups &amp; Portable Exports
        </h2>
        <p className="mt-1 max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
          Export full checksummed JSON snapshots (optionally encrypted with a zero-knowledge
          passphrase), import via safe LWW Merge or double-confirmed Full Replace, or export a
          spreadsheet-ready Full Ledger CSV.
        </p>
      </div>

      {/* Dedicated clean slot for Phase 12 Google Drive Snapshots */}
      <DriveBackupSlot>{driveSlot}</DriveBackupSlot>

      {/* Layer 3 — Export Portable JSON Backup */}
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
              <DatabaseIcon className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                Export Portable JSON Backup (Layer 3)
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Last local backup:{' '}
                {formatShortDateTime(lastBackupAt, 'Never exported on this device')}
              </p>
            </div>
          </div>
        </div>

        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            name="encryptBackup"
            checked={encryptEnabled}
            onChange={(event) => {
              setEncryptEnabled(event.target.checked);
              setExportMsg(null);
            }}
            className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-[var(--text-primary)]">
              Protect backup with a passphrase (PBKDF2 + AES-256-GCM)
            </span>
            <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
              Device-local PIN hashes and session credentials are never included in backups.
            </span>
          </span>
        </label>

        {encryptEnabled ? (
          <div className="space-y-3 rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] p-3.5">
            <div className="flex items-start gap-2 text-xs leading-relaxed text-[var(--status-amber-fg)]">
              <KeyIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                <strong>Zero-knowledge warning — no recovery backdoor:</strong> FinPulse never
                stores or sends this passphrase anywhere. If you forget it, this encrypted backup
                cannot be decrypted or recovered. Leading/trailing spaces are kept verbatim.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="backup-export-pass"
                  className="block text-xs font-medium text-[var(--text-primary)]"
                >
                  Backup Passphrase
                </label>
                <input
                  id="backup-export-pass"
                  name="backupPassphrase"
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  value={exportPass}
                  onChange={(event) => {
                    setExportPass(event.target.value);
                    setExportMsg(null);
                  }}
                  placeholder="Enter passphrase…"
                  className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="backup-export-pass-confirm"
                  className="block text-xs font-medium text-[var(--text-primary)]"
                >
                  Confirm Passphrase
                </label>
                <input
                  id="backup-export-pass-confirm"
                  name="backupPassphraseConfirm"
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  value={exportPassConfirm}
                  onChange={(event) => {
                    setExportPassConfirm(event.target.value);
                    setExportMsg(null);
                  }}
                  placeholder="Re-enter passphrase…"
                  className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
                />
              </div>
            </div>
            {exportPass.length > 0 && exportPass.length < 8 ? (
              <p className="text-xs text-[var(--status-amber-fg)]">
                Tip: Passphrases under 8 characters are easier to guess. Consider a longer phrase.
              </p>
            ) : null}
          </div>
        ) : null}

        {exportMsg !== null ? (
          <p
            role={exportMsg.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`text-xs ${
              exportMsg.kind === 'error'
                ? 'text-[var(--status-rose-fg)]'
                : 'text-[var(--status-emerald-fg)]'
            }`}
          >
            {exportMsg.text}
          </p>
        ) : null}

        <button
          type="button"
          disabled={exportBusy}
          onClick={handleExportJson}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          <DownloadIcon className="h-3.5 w-3.5" />
          <span>
            {exportBusy
              ? encryptEnabled
                ? 'Encrypting & Exporting…'
                : 'Exporting…'
              : encryptEnabled
                ? 'Export Encrypted Backup'
                : 'Export JSON Backup'}
          </span>
        </button>
      </div>

      {/* Layer 3 — Import & Restore JSON Backup */}
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-panel)] text-[var(--text-primary)]">
            <UploadIcon className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Import &amp; Restore JSON Backup
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Validates format, version, passphrase, and SHA-256 integrity before changing any local
              data. Max file size: 25&nbsp;MB.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)] focus-within:ring-offset-1">
            <UploadIcon className="h-3.5 w-3.5" />
            <span>{importFileName !== null ? 'Choose Different File' : 'Select Backup .json'}</span>
            <input
              ref={fileInputRef}
              type="file"
              name="backupFile"
              accept="application/json,.json"
              className="sr-only"
              onChange={(event) => {
                handleFilePicked(event.target.files?.[0]);
              }}
            />
          </label>
          {importFileName !== null ? (
            <>
              <span className="min-w-0 truncate text-xs text-[var(--text-secondary)]">
                {importFileName}
              </span>
              <button
                type="button"
                onClick={() => {
                  resetImportState();
                  setImportMsg(null);
                }}
                className="text-xs font-semibold text-[var(--text-muted)] underline hover:text-[var(--text-primary)]"
              >
                Clear
              </button>
            </>
          ) : null}
        </div>

        {needsPassphrase ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              handleUnlockImport();
            }}
            className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <ShieldIcon className="h-4 w-4 text-[var(--accent)]" />
              <span>This backup is encrypted. Enter its passphrase to preview &amp; verify.</span>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="backup-import-pass"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Passphrase
                </label>
                <input
                  id="backup-import-pass"
                  name="importPassphrase"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={importPass}
                  onChange={(event) => {
                    setImportPass(event.target.value);
                    setImportMsg(null);
                  }}
                  placeholder="Enter exact passphrase…"
                  className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
                />
              </div>
              <button
                type="submit"
                disabled={importBusy}
                className="h-9 shrink-0 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {importBusy ? 'Decrypting…' : 'Decrypt & Verify'}
              </button>
            </div>
          </form>
        ) : null}

        {importPreview !== null ? (
          <div className="space-y-4">
            <BackupPreviewPanel preview={importPreview} />
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={importBusy}
                onClick={handleMerge}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <span>{importBusy ? 'Merging…' : 'Merge Backup (Keep Newer Edits)'}</span>
              </button>
              <button
                type="button"
                disabled={importBusy}
                onClick={() => {
                  setReplaceModalOpen(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-4 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 disabled:opacity-50 dark:hover:brightness-110"
              >
                <span>Replace All Local Data…</span>
              </button>
            </div>
          </div>
        ) : null}

        {importMsg !== null ? (
          <p
            role={importMsg.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`text-xs leading-relaxed ${
              importMsg.kind === 'error'
                ? 'text-[var(--status-rose-fg)]'
                : 'text-[var(--status-emerald-fg)]'
            }`}
          >
            {importMsg.text}
          </p>
        ) : null}
      </div>

      {/* Full Ledger CSV Export */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">
          Full Ledger CSV Export
        </h3>
        <p className="max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
          Exports every non-deleted transaction (including split details) with a UTF-8 BOM for
          Windows Excel Bengali rendering and formula-injection escaping on text columns only.
          Numeric columns export unmasked and keep negative signs intact.
        </p>
        {csvMsg !== null ? (
          <p
            role={csvMsg.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`text-xs ${
              csvMsg.kind === 'error'
                ? 'text-[var(--status-rose-fg)]'
                : 'text-[var(--status-emerald-fg)]'
            }`}
          >
            {csvMsg.text}
          </p>
        ) : null}
        <button
          type="button"
          disabled={csvBusy}
          onClick={handleExportFullCsv}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
        >
          <DownloadIcon className="h-3.5 w-3.5" />
          <span>{csvBusy ? 'Generating CSV…' : 'Export Full CSV'}</span>
        </button>
      </div>

      {importPreview !== null ? (
        <FullReplaceConfirmModal
          key={importPreview.sha256Checksum}
          open={replaceModalOpen}
          preview={importPreview}
          busy={importBusy}
          onDownloadSafety={handleDownloadPreReplaceSafety}
          onConfirm={handleFullReplaceConfirm}
          onCancel={() => {
            setReplaceModalOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
