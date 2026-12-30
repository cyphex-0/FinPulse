import { useCallback, useEffect, useRef, useState } from 'react';
import { BackupError, type BackupPreviewSummary } from '../../../shared/backup';
import {
  DRIVE_BACKUP_FOLDER_NAME,
  type DriveSnapshotMetadata,
  type DriveStatusResponse,
} from '../../../shared/drive';
import type { SyncedSnapshotV1 } from '../../../shared/schema';
import { useAuth } from '../../auth/auth-context';
import { getConfiguredGoogleClientId, loadGoogleOAuthScript } from '../../auth/google-gsi';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { formatShortDateTime } from '../../components/date-format';
import {
  AlertTriangleIcon,
  CloudOffIcon,
  DownloadIcon,
  HardDriveIcon,
  KeyIcon,
  LockIcon,
  RefreshIcon,
  ShieldIcon,
  UploadIcon,
} from '../../components/Icons';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { downloadJsonFile } from '../backup/backup-download';
import {
  exportBackupJson,
  importBackupFullReplace,
  importBackupMerge,
  inspectBackupFile,
  recordLocalBackupCompletedAt,
} from '../backup/backup-service';
import { BackupPreviewPanel, FullReplaceConfirmModal } from '../backup/BackupsView';
import { createDriveApiClient, DriveApiError } from './drive-api-client';
import {
  backupNowToDrive,
  formatSnapshotSize,
  launchDrivePopupAuth,
  launchDriveRedirectAuth,
  mapDriveErrorCodeToMessage,
  notifyDriveBackupTimestamp,
  parseDriveCallbackParams,
} from './drive-backup-service';

type DrivePanelMode =
  'loading' | 'unconfigured' | 'disconnected' | 'popup_blocked' | 'needs_reconnect' | 'connected';

const DRIVE_API = createDriveApiClient();

function stripDriveCallbackQueryParams(): void {
  const url = new URL(window.location.href);
  if (url.searchParams.has('drive') || url.searchParams.has('code')) {
    url.searchParams.delete('drive');
    url.searchParams.delete('code');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }
}

export function DriveBackupPanel() {
  const {
    state: { status: authStatus, profile, isOnline },
    actions: { markSessionExpired },
  } = useAuth();
  const { timeZone, todayLocalDate } = usePreferences();

  const submittingRef = useRef(false);
  const restoreGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [initialCallback] = useState(() =>
    parseDriveCallbackParams(typeof window === 'undefined' ? '' : window.location.search),
  );
  const initialNeedsConsent =
    initialCallback.kind === 'error' && initialCallback.code === 'missing_refresh_token';
  const preserveNeedsReconnectRef = useRef(initialNeedsConsent);

  const [mode, setMode] = useState<DrivePanelMode>(() =>
    initialNeedsConsent ? 'needs_reconnect' : 'loading',
  );
  const [driveStatus, setDriveStatus] = useState<DriveStatusResponse | null>(null);
  const [requireConsent, setRequireConsent] = useState(initialNeedsConsent);
  const [snapshots, setSnapshots] = useState<DriveSnapshotMetadata[]>([]);
  const [snapshotsBusy, setSnapshotsBusy] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);

  const [encryptUpload, setEncryptUpload] = useState(false);
  const [uploadPass, setUploadPass] = useState('');
  const [uploadPassConfirm, setUploadPassConfirm] = useState('');
  const [uploadPassError, setUploadPassError] = useState<string | null>(null);
  const [uploadPassConfirmError, setUploadPassConfirmError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(
    () => {
      if (initialCallback.kind === 'connected') {
        return {
          kind: 'ok',
          text: `Connected Google Drive. Snapshots are stored inside your visible “${DRIVE_BACKUP_FOLDER_NAME}” folder.`,
        };
      }
      if (initialCallback.kind === 'error') {
        return {
          kind: 'error',
          text: mapDriveErrorCodeToMessage(initialCallback.code),
        };
      }
      return null;
    },
  );

  // Restore state (reuses Phase 11 preview, passphrase decrypt, Merge & double-confirm Replace verbatim).
  const [restoreTarget, setRestoreTarget] = useState<DriveSnapshotMetadata | null>(null);
  const [restoreRawJson, setRestoreRawJson] = useState<string | null>(null);
  const [restoreNeedsPass, setRestoreNeedsPass] = useState(false);
  const [restorePass, setRestorePass] = useState('');
  const [restorePassError, setRestorePassError] = useState<string | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restorePreview, setRestorePreview] = useState<BackupPreviewSummary | null>(null);
  const [restoreSnapshot, setRestoreSnapshot] = useState<SyncedSnapshotV1 | null>(null);
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);

  const canCallDrive = isOnline && authStatus === 'authenticated';
  const configuredClientId = getConfiguredGoogleClientId();

  const clearRestoreState = useCallback(() => {
    restoreGenRef.current += 1;
    setRestoreTarget(null);
    setRestoreRawJson(null);
    setRestoreNeedsPass(false);
    setRestorePass('');
    setRestorePassError(null);
    setRestoreBusy(false);
    setRestorePreview(null);
    setRestoreSnapshot(null);
    setReplaceModalOpen(false);
  }, []);

  const loadSnapshots = useCallback(
    async (isActive?: () => boolean) => {
      const stillActive = () => mountedRef.current && (isActive?.() ?? true);
      if (stillActive()) {
        setSnapshotsBusy(true);
      }
      try {
        const listed = await DRIVE_API.listSnapshots();
        if (!stillActive()) {
          return;
        }
        setSnapshots(listed.snapshots);
      } catch (err: unknown) {
        if (!stillActive()) {
          return;
        }
        if (err instanceof DriveApiError) {
          if (err.code === 'unauthorized') {
            markSessionExpired();
            return;
          }
          if (err.code === 'drive_token_revoked' || err.code === 'drive_not_connected') {
            setMode('needs_reconnect');
            setRequireConsent(false);
            setSnapshots([]);
            notifyDriveBackupTimestamp(null);
            setFeedback({ kind: 'error', text: err.message });
            return;
          }
          setFeedback({ kind: 'error', text: err.message });
        } else {
          setFeedback({ kind: 'error', text: 'Could not load Google Drive snapshots.' });
        }
      } finally {
        if (stillActive()) {
          setSnapshotsBusy(false);
        }
      }
    },
    [markSessionExpired],
  );

  // Strip redirect fallback query params cleanly on mount without triggering extra render.
  useEffect(() => {
    if (initialCallback.kind !== 'none') {
      stripDriveCallbackQueryParams();
    }
  }, [initialCallback.kind]);

  useEffect(() => {
    if (!canCallDrive) {
      return undefined;
    }
    let active = true;
    void DRIVE_API.getStatus()
      .then(async (status) => {
        if (!active) {
          return;
        }
        setDriveStatus(status);
        notifyDriveBackupTimestamp(status.lastBackupAt);

        if (!status.configured || configuredClientId.length === 0) {
          preserveNeedsReconnectRef.current = false;
          setMode('unconfigured');
          setSnapshots([]);
          return;
        }
        // Preserve `needs_reconnect` + consent prompt after `?drive=error&code=missing_refresh_token`
        // even when a previous Drive credential row still exists in D1.
        if (preserveNeedsReconnectRef.current) {
          setMode('needs_reconnect');
          setRequireConsent(true);
          setSnapshots([]);
          return;
        }
        if (status.connected) {
          setMode('connected');
          setRequireConsent(false);
          await loadSnapshots(() => active);
        } else {
          setMode((prev) => (prev === 'needs_reconnect' ? 'needs_reconnect' : 'disconnected'));
          setSnapshots([]);
        }
      })
      .catch((err: unknown) => {
        if (!active) {
          return;
        }
        if (err instanceof DriveApiError && err.code === 'unauthorized') {
          markSessionExpired();
          return;
        }
        if (!preserveNeedsReconnectRef.current) {
          setMode('disconnected');
        }
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to check Google Drive status.',
        });
      });
    return () => {
      active = false;
    };
  }, [canCallDrive, configuredClientId.length, loadSnapshots, markSessionExpired]);

  const effectiveMode: DrivePanelMode =
    configuredClientId.length === 0
      ? 'unconfigured'
      : !canCallDrive && mode === 'loading'
        ? 'disconnected'
        : mode;

  const handlePopupConnect = async (consentOverride?: boolean) => {
    if (!canCallDrive || authBusy) {
      return;
    }
    setFeedback(null);
    setAuthBusy(true);
    try {
      const gsiState = await loadGoogleOAuthScript();
      if (gsiState === 'unconfigured') {
        setMode('unconfigured');
        setFeedback({ kind: 'error', text: mapDriveErrorCodeToMessage('drive_not_configured') });
        return;
      }
      if (gsiState === 'offline') {
        setFeedback({
          kind: 'error',
          text: 'Connect to the internet to link Google Drive.',
        });
        return;
      }
      if (gsiState !== 'ready' || window.google?.accounts?.oauth2 === undefined) {
        setFeedback({
          kind: 'error',
          text: 'Could not load Google authorization script. Check network/blocker settings and retry.',
        });
        return;
      }

      const useConsent = consentOverride ?? requireConsent;
      const result = await launchDrivePopupAuth(window.google.accounts.oauth2, {
        clientId: configuredClientId,
        ...(profile !== null ? { loginHint: profile.email } : {}),
        ...(useConsent ? { requireConsent: true } : {}),
      });

      if (result.status === 'popup_blocked') {
        setMode('popup_blocked');
        setFeedback({
          kind: 'info',
          text: 'Browser blocked the Google popup window. Continue with the redirect flow below or allow popups for this site.',
        });
        return;
      }
      if (result.status === 'cancelled') {
        setFeedback({
          kind: 'info',
          text: 'Google Drive connection window was closed before completing authorization.',
        });
        return;
      }
      if (result.status === 'error') {
        setFeedback({ kind: 'error', text: mapDriveErrorCodeToMessage(result.code) });
        return;
      }

      const status = await DRIVE_API.exchangeOAuthCode(result.code);
      preserveNeedsReconnectRef.current = false;
      setDriveStatus(status);
      notifyDriveBackupTimestamp(status.lastBackupAt);
      setRequireConsent(false);
      setMode('connected');
      setFeedback({
        kind: 'ok',
        text: `Google Drive connected. Ready for 1-tap backups inside “${DRIVE_BACKUP_FOLDER_NAME}”.`,
      });
      await loadSnapshots();
    } catch (err: unknown) {
      if (err instanceof DriveApiError) {
        if (err.code === 'unauthorized') {
          markSessionExpired();
          return;
        }
        if (err.code === 'missing_refresh_token') {
          setRequireConsent(true);
          setMode('needs_reconnect');
          setFeedback({ kind: 'error', text: mapDriveErrorCodeToMessage(err.code) });
          return;
        }
        setFeedback({ kind: 'error', text: err.message });
      } else {
        setFeedback({ kind: 'error', text: 'Could not connect Google Drive.' });
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRedirectConnect = async () => {
    if (!canCallDrive || authBusy) {
      return;
    }
    setFeedback(null);
    setAuthBusy(true);
    try {
      const gsiState = await loadGoogleOAuthScript();
      if (gsiState !== 'ready' || window.google?.accounts?.oauth2 === undefined) {
        setFeedback({
          kind: 'error',
          text: 'Could not load Google authorization script. Check your connection and retry.',
        });
        setAuthBusy(false);
        return;
      }
      const { state, redirectUri } = await DRIVE_API.startRedirectOAuth();
      launchDriveRedirectAuth(window.google.accounts.oauth2, {
        clientId: configuredClientId,
        redirectUri,
        state,
        ...(profile !== null ? { loginHint: profile.email } : {}),
        ...(requireConsent ? { requireConsent: true } : {}),
      });
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.code === 'unauthorized') {
        markSessionExpired();
        return;
      }
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to start redirect fallback.',
      });
      setAuthBusy(false);
    }
  };

  const handleBackupNow = () => {
    if (!canCallDrive || submittingRef.current || uploadBusy) {
      return;
    }
    setFeedback(null);
    setUploadPassError(null);
    setUploadPassConfirmError(null);

    if (encryptUpload) {
      if (uploadPass.length === 0 || uploadPass.trim().length === 0) {
        setUploadPassError('Enter a non-empty passphrase to encrypt.');
        document.getElementById('drive-export-pass')?.focus();
        return;
      }
      if (uploadPass !== uploadPassConfirm) {
        setUploadPassConfirmError('Passphrase entries do not match.');
        document.getElementById('drive-export-pass-confirm')?.focus();
        return;
      }
    }

    submittingRef.current = true;
    setUploadBusy(true);
    void backupNowToDrive(DRIVE_API, getAppDb(), {
      timezone: timeZone,
      localDate: todayLocalDate,
      ...(encryptUpload ? { passphrase: uploadPass } : {}),
    })
      .then((res) => {
        setDriveStatus(res.status);
        setUploadPass('');
        setUploadPassConfirm('');
        setSnapshots((prev) => [
          res.snapshot,
          ...prev.filter((item) => item.id !== res.snapshot.id),
        ]);
        setFeedback({
          kind: 'ok',
          text: `Uploaded ${res.snapshot.name} (${String(res.recordCount)} records${res.snapshot.encrypted ? ', encrypted' : ''}) to “${DRIVE_BACKUP_FOLDER_NAME}”.`,
        });
      })
      .catch((err: unknown) => {
        if (err instanceof DriveApiError) {
          if (err.code === 'unauthorized') {
            markSessionExpired();
            return;
          }
          if (err.code === 'drive_token_revoked' || err.code === 'drive_not_connected') {
            setMode('needs_reconnect');
            setRequireConsent(false);
            setSnapshots([]);
            notifyDriveBackupTimestamp(null);
            setFeedback({ kind: 'error', text: err.message });
            return;
          }
          setFeedback({ kind: 'error', text: err.message });
        } else {
          setFeedback({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Unable to upload backup to Drive.',
          });
        }
      })
      .finally(() => {
        submittingRef.current = false;
        setUploadBusy(false);
      });
  };

  const handleStartRestore = (item: DriveSnapshotMetadata) => {
    if (!canCallDrive || restoreBusy) {
      return;
    }
    clearRestoreState();
    const gen = restoreGenRef.current;
    setRestoreTarget(item);
    setRestoreBusy(true);
    setFeedback(null);

    void DRIVE_API.downloadSnapshotText(item.id)
      .then(async (rawText) => {
        if (restoreGenRef.current !== gen) {
          return;
        }
        setRestoreRawJson(rawText);
        const inspected = await inspectBackupFile(rawText);
        if (restoreGenRef.current !== gen) {
          return;
        }
        if (inspected.status === 'needs_passphrase') {
          setRestoreNeedsPass(true);
          return;
        }
        setRestorePreview(inspected.preview);
        setRestoreSnapshot(inspected.snapshot);
      })
      .catch((err: unknown) => {
        if (restoreGenRef.current !== gen) {
          return;
        }
        if (err instanceof DriveApiError) {
          if (err.code === 'unauthorized') {
            markSessionExpired();
            clearRestoreState();
            return;
          }
          if (err.code === 'drive_token_revoked' || err.code === 'drive_not_connected') {
            setMode('needs_reconnect');
            setSnapshots([]);
            notifyDriveBackupTimestamp(null);
            clearRestoreState();
            setFeedback({ kind: 'error', text: err.message });
            return;
          }
        }
        clearRestoreState();
        setFeedback({
          kind: 'error',
          text:
            err instanceof BackupError || err instanceof Error
              ? err.message
              : 'Could not download or verify Drive snapshot.',
        });
      })
      .finally(() => {
        if (restoreGenRef.current === gen) {
          setRestoreBusy(false);
        }
      });
  };

  const handleUnlockRestore = () => {
    if (restoreRawJson === null || restoreBusy) {
      return;
    }
    setRestorePassError(null);
    if (restorePass.length === 0) {
      setRestorePassError('Enter the passphrase used to encrypt this snapshot.');
      document.getElementById('drive-restore-pass')?.focus();
      return;
    }
    const gen = restoreGenRef.current;
    setRestoreBusy(true);
    setFeedback(null);
    const pass = restorePass;
    void inspectBackupFile(restoreRawJson, pass)
      .then((res) => {
        if (restoreGenRef.current !== gen) {
          return;
        }
        if (res.status === 'ready') {
          setRestoreNeedsPass(false);
          setRestorePass('');
          setRestorePassError(null);
          setRestorePreview(res.preview);
          setRestoreSnapshot(res.snapshot);
        }
      })
      .catch((err: unknown) => {
        if (restoreGenRef.current !== gen) {
          return;
        }
        setFeedback({
          kind: 'error',
          text:
            err instanceof BackupError || err instanceof Error
              ? err.message
              : 'Unable to decrypt Drive snapshot.',
        });
      })
      .finally(() => {
        if (restoreGenRef.current === gen) {
          setRestoreBusy(false);
        }
      });
  };

  const handleMergeRestore = () => {
    if (restoreSnapshot === null || restoreBusy) {
      return;
    }
    setRestoreBusy(true);
    setFeedback(null);
    void importBackupMerge(getDefaultSyncOutbox(), getAppDb(), restoreSnapshot)
      .then((res) => {
        clearRestoreState();
        setFeedback({
          kind: 'ok',
          text: `Drive snapshot merged — ${String(res.insertedCount)} added, ${String(res.updatedCount)} updated, ${String(res.conflictResolvedCount)} conflicts resolved, ${String(res.skippedCount)} newer/identical local rows preserved.`,
        });
      })
      .catch((err: unknown) => {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Merge failed with no local changes.',
        });
      })
      .finally(() => {
        setRestoreBusy(false);
      });
  };

  const handleFullReplaceConfirm = () => {
    if (restoreSnapshot === null || restoreBusy) {
      return;
    }
    setRestoreBusy(true);
    setFeedback(null);
    void importBackupFullReplace(getDefaultSyncOutbox(), getAppDb(), restoreSnapshot)
      .then((res) => {
        clearRestoreState();
        setFeedback({
          kind: 'ok',
          text: `Drive snapshot restored via Full Replace — ${String(res.replacedTotal)} records replaced atomically and queued for sync.`,
        });
      })
      .catch((err: unknown) => {
        setReplaceModalOpen(false);
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Full Replace failed with no local changes.',
        });
      })
      .finally(() => {
        setRestoreBusy(false);
      });
  };

  const handleDownloadPreReplaceSafety = async () => {
    const db = getAppDb();
    const res = await exportBackupJson(db, {
      timezone: timeZone,
      localDate: todayLocalDate,
    });
    downloadJsonFile(res.json, `safety-before-drive-replace-${todayLocalDate}.json`);
    await recordLocalBackupCompletedAt(db, res.envelope.exportedAt);
  };

  const handleConfirmDisconnect = () => {
    if (disconnectBusy) {
      return;
    }
    setDisconnectBusy(true);
    setFeedback(null);
    void DRIVE_API.disconnect()
      .then((res) => {
        preserveNeedsReconnectRef.current = false;
        setDisconnectOpen(false);
        clearRestoreState();
        setDriveStatus((prev) =>
          prev !== null
            ? {
                ...prev,
                connected: false,
                lastBackupAt: null,
                lastBackupFileId: null,
                lastBackupChecksum: null,
                scope: null,
              }
            : null,
        );
        setSnapshots([]);
        setRequireConsent(false);
        setMode('disconnected');
        notifyDriveBackupTimestamp(null);
        setFeedback({
          kind: 'ok',
          text: res.revokedUpstream
            ? 'Google Drive disconnected and access revoked. Your FinPulse sign-in and offline access remain active.'
            : 'Google Drive disconnected locally. Your FinPulse sign-in and offline access remain active.',
        });
      })
      .catch((err: unknown) => {
        setDisconnectOpen(false);
        if (err instanceof DriveApiError && err.code === 'unauthorized') {
          markSessionExpired();
          return;
        }
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to disconnect Google Drive.',
        });
      })
      .finally(() => {
        setDisconnectBusy(false);
      });
  };

  return (
    <section
      aria-labelledby="drive-backup-heading"
      data-slot="phase-12-drive-backup"
      className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
            <HardDriveIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="drive-backup-heading"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                Google Drive Snapshots (Layer 2)
              </h3>
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                <code translate="no" className="font-mono">
                  drive.file
                </code>
              </span>
            </div>
            <p className="mt-0.5 max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
              Stores encrypted or plain JSON snapshots inside your visible{' '}
              <span translate="no" className="font-medium text-[var(--text-secondary)]">
                {DRIVE_BACKUP_FOLDER_NAME}
              </span>{' '}
              folder. Refresh tokens stay encrypted at rest on the server and never touch browser
              storage.
            </p>
          </div>
        </div>

        {effectiveMode === 'connected' ? (
          <span className="rounded-full border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--status-emerald-fg)]">
            Connected
          </span>
        ) : null}
      </div>

      {!isOnline ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5 text-xs text-[var(--status-amber-fg)]"
        >
          <CloudOffIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            You are offline. Google Drive backups require an internet connection — local JSON and
            CSV exports below continue working 100% offline.
          </span>
        </div>
      ) : authStatus !== 'authenticated' ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5 text-xs text-[var(--status-amber-fg)]"
        >
          Cloud session expired. Sign in again to manage Google Drive snapshots. Local backups below
          still work offline.
        </div>
      ) : null}

      {feedback !== null ? (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          aria-live={feedback.kind === 'error' ? undefined : 'polite'}
          className={`rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${
            feedback.kind === 'error'
              ? 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
              : feedback.kind === 'ok'
                ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                : 'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]'
          }`}
        >
          {feedback.text}
        </p>
      ) : null}

      {effectiveMode === 'loading' ? (
        <p role="status" aria-live="polite" className="text-xs text-[var(--text-muted)]">
          Checking Google Drive connection…
        </p>
      ) : effectiveMode === 'unconfigured' ? (
        <p className="text-xs text-[var(--text-muted)]">
          Google Drive snapshots are not yet configured for this workspace. Local JSON and CSV
          exports below continue working 100% offline.
        </p>
      ) : effectiveMode === 'disconnected' ||
        effectiveMode === 'popup_blocked' ||
        effectiveMode === 'needs_reconnect' ? (
        <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
          {effectiveMode === 'needs_reconnect' ? (
            <div className="flex items-start gap-2 text-xs text-[var(--status-amber-fg)]">
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                {requireConsent
                  ? 'Google did not return a refresh token for this session. Use Reconnect with Consent once so 1-tap backups work silently going forward.'
                  : 'Your Google Drive connection needs to be linked again. Disconnecting or reconnecting never affects your FinPulse sign-in.'}
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canCallDrive || authBusy}
              onClick={() => {
                void handlePopupConnect(requireConsent);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <HardDriveIcon className="h-3.5 w-3.5" />
              <span>
                {authBusy
                  ? 'Connecting…'
                  : effectiveMode === 'popup_blocked'
                    ? 'Try Popup Again'
                    : requireConsent
                      ? 'Reconnect with Consent'
                      : effectiveMode === 'needs_reconnect'
                        ? 'Reconnect Google Drive'
                        : 'Connect Google Drive'}
              </span>
            </button>

            {effectiveMode === 'popup_blocked' ? (
              <button
                type="button"
                disabled={!canCallDrive || authBusy}
                onClick={() => {
                  void handleRedirectConnect();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>Continue with Redirect</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Backup Now Controls */}
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <span>
                Last Drive backup:{' '}
                <strong className="font-medium text-[var(--text-primary)] tabular-nums">
                  {formatShortDateTime(driveStatus?.lastBackupAt ?? null, 'Never backed up')}
                </strong>
              </span>
              <span className="text-[var(--text-muted)]">Max 15&nbsp;MB UTF-8 per snapshot</span>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                name="encryptDriveBackup"
                checked={encryptUpload}
                onChange={(event) => {
                  setEncryptUpload(event.target.checked);
                  setUploadPassError(null);
                  setUploadPassConfirmError(null);
                  setFeedback(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
              />
              <span className="min-w-0 text-xs leading-relaxed text-[var(--text-primary)]">
                Encrypt snapshot with a passphrase (zero-knowledge PBKDF2 + AES-256-GCM before
                upload)
              </span>
            </label>

            {encryptUpload ? (
              <div className="space-y-3 rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] p-3">
                <div className="flex items-start gap-2 text-xs leading-relaxed text-[var(--status-amber-fg)]">
                  <KeyIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    <strong>Zero-knowledge warning — no recovery backdoor:</strong> The server never
                    receives this passphrase. If you forget it, this Drive snapshot cannot be
                    decrypted.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="drive-export-pass"
                      className="block text-xs font-medium text-[var(--text-primary)]"
                    >
                      Snapshot Passphrase
                    </label>
                    <input
                      id="drive-export-pass"
                      name="driveBackupPassphrase"
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      value={uploadPass}
                      aria-invalid={uploadPassError !== null ? true : undefined}
                      aria-describedby={
                        uploadPassError !== null ? 'drive-export-pass-err' : undefined
                      }
                      onChange={(event) => {
                        setUploadPass(event.target.value);
                        setUploadPassError(null);
                        setFeedback(null);
                      }}
                      placeholder="Enter passphrase…"
                      className={`mt-1 h-9 w-full rounded-lg border bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] ${
                        uploadPassError !== null
                          ? 'border-[var(--status-rose-border)]'
                          : 'border-[var(--border-strong)]'
                      }`}
                    />
                    {uploadPassError !== null ? (
                      <p
                        id="drive-export-pass-err"
                        role="alert"
                        className="mt-1 text-[11px] text-[var(--status-rose-fg)]"
                      >
                        {uploadPassError}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label
                      htmlFor="drive-export-pass-confirm"
                      className="block text-xs font-medium text-[var(--text-primary)]"
                    >
                      Confirm Passphrase
                    </label>
                    <input
                      id="drive-export-pass-confirm"
                      name="driveBackupPassphraseConfirm"
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      value={uploadPassConfirm}
                      aria-invalid={uploadPassConfirmError !== null ? true : undefined}
                      aria-describedby={
                        uploadPassConfirmError !== null
                          ? 'drive-export-pass-confirm-err'
                          : undefined
                      }
                      onChange={(event) => {
                        setUploadPassConfirm(event.target.value);
                        setUploadPassConfirmError(null);
                        setFeedback(null);
                      }}
                      placeholder="Re-enter passphrase…"
                      className={`mt-1 h-9 w-full rounded-lg border bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] ${
                        uploadPassConfirmError !== null
                          ? 'border-[var(--status-rose-border)]'
                          : 'border-[var(--border-strong)]'
                      }`}
                    />
                    {uploadPassConfirmError !== null ? (
                      <p
                        id="drive-export-pass-confirm-err"
                        role="alert"
                        className="mt-1 text-[11px] text-[var(--status-rose-fg)]"
                      >
                        {uploadPassConfirmError}
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={!canCallDrive || uploadBusy}
                onClick={handleBackupNow}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <UploadIcon className="h-3.5 w-3.5" />
                <span>
                  {uploadBusy
                    ? encryptUpload
                      ? 'Encrypting & Uploading…'
                      : 'Uploading…'
                    : 'Backup to Drive Now'}
                </span>
              </button>

              <button
                type="button"
                disabled={!canCallDrive || disconnectBusy}
                onClick={() => {
                  setDisconnectOpen(true);
                }}
                className="h-9 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 text-xs font-semibold text-[var(--status-rose-fg)] transition-colors hover:brightness-95 disabled:opacity-50 dark:hover:brightness-110"
              >
                Disconnect Drive
              </button>
            </div>
          </div>

          {/* Snapshot Browser */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                Drive Snapshots ({String(snapshots.length)})
              </h4>
              <button
                type="button"
                disabled={!canCallDrive || snapshotsBusy}
                onClick={() => {
                  void loadSnapshots();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              >
                <RefreshIcon
                  className={`h-3.5 w-3.5 ${snapshotsBusy ? 'animate-spin motion-reduce:animate-none' : ''}`}
                />
                <span>{snapshotsBusy ? 'Refreshing…' : 'Refresh'}</span>
              </button>
            </div>

            {snapshots.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-4 text-center text-xs text-[var(--text-muted)]">
                No snapshots found in{' '}
                <span translate="no" className="font-medium">
                  {DRIVE_BACKUP_FOLDER_NAME}
                </span>{' '}
                yet. Tap “Backup to Drive Now” to save your first snapshot.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                {snapshots.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          translate="no"
                          className="min-w-0 truncate font-mono text-xs font-semibold text-[var(--text-primary)]"
                        >
                          {item.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                            item.encrypted
                              ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                              : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {item.encrypted ? <LockIcon className="h-3 w-3" /> : null}
                          <span>{item.encrypted ? 'Encrypted' : 'Plain JSON'}</span>
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatShortDateTime(item.createdTime ?? item.modifiedTime, 'Unknown date')}
                        {' · '}
                        {formatSnapshotSize(item.sizeBytes)}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={!canCallDrive || restoreBusy}
                      onClick={() => {
                        handleStartRestore(item);
                      }}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    >
                      <DownloadIcon className="h-3.5 w-3.5" />
                      <span>
                        {restoreBusy && restoreTarget?.id === item.id ? 'Loading…' : 'Restore'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Shared Phase 11 Passphrase Prompt & Preview for Selected Drive Snapshot */}
          {restoreNeedsPass && restoreTarget !== null ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                handleUnlockRestore();
              }}
              className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <ShieldIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <span className="min-w-0 truncate">
                    Enter passphrase for <span translate="no">{restoreTarget.name}</span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={clearRestoreState}
                  className="text-xs font-semibold text-[var(--text-muted)] underline hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="drive-restore-pass"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Passphrase
                  </label>
                  <input
                    id="drive-restore-pass"
                    name="driveRestorePassphrase"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={restorePass}
                    aria-invalid={restorePassError !== null ? true : undefined}
                    aria-describedby={
                      restorePassError !== null ? 'drive-restore-pass-err' : undefined
                    }
                    onChange={(event) => {
                      setRestorePass(event.target.value);
                      setRestorePassError(null);
                      setFeedback(null);
                    }}
                    placeholder="Enter exact passphrase…"
                    className={`mt-1 h-9 w-full rounded-lg border bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] ${
                      restorePassError !== null
                        ? 'border-[var(--status-rose-border)]'
                        : 'border-[var(--border-strong)]'
                    }`}
                  />
                  {restorePassError !== null ? (
                    <p
                      id="drive-restore-pass-err"
                      role="alert"
                      className="mt-1 text-[11px] text-[var(--status-rose-fg)]"
                    >
                      {restorePassError}
                    </p>
                  ) : null}
                </div>
                <button
                  type="submit"
                  disabled={restoreBusy}
                  className="h-9 shrink-0 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {restoreBusy ? 'Decrypting…' : 'Decrypt & Verify'}
                </button>
              </div>
            </form>
          ) : null}

          {restorePreview !== null ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="min-w-0 truncate">
                  Selected:{' '}
                  <strong translate="no" className="font-mono">
                    {restoreTarget?.name}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={clearRestoreState}
                  className="font-semibold text-[var(--text-muted)] underline hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
              </div>
              <BackupPreviewPanel preview={restorePreview} />
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={restoreBusy}
                  onClick={handleMergeRestore}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <span>{restoreBusy ? 'Merging…' : 'Merge Snapshot (Keep Newer Edits)'}</span>
                </button>
                <button
                  type="button"
                  disabled={restoreBusy}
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
        </div>
      )}

      <ConfirmDialog
        open={disconnectOpen}
        title="Disconnect Google Drive?"
        description="This revokes and removes the encrypted Google Drive refresh token from FinPulse. Your existing snapshots stay safely in Google Drive, and your FinPulse Google sign-in and offline workspace remain 100% active."
        confirmLabel={disconnectBusy ? 'Disconnecting…' : 'Disconnect Drive'}
        tone="danger"
        busy={disconnectBusy}
        onCancel={() => {
          setDisconnectOpen(false);
        }}
        onConfirm={handleConfirmDisconnect}
      />

      {restorePreview !== null ? (
        <FullReplaceConfirmModal
          key={restorePreview.sha256Checksum}
          open={replaceModalOpen}
          preview={restorePreview}
          busy={restoreBusy}
          onDownloadSafety={handleDownloadPreReplaceSafety}
          onConfirm={handleFullReplaceConfirm}
          onCancel={() => {
            setReplaceModalOpen(false);
          }}
        />
      ) : null}
    </section>
  );
}
