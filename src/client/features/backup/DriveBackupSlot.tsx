import type { ReactNode } from 'react';
import { HardDriveIcon } from '../../components/Icons';

export interface DriveBackupSlotProps {
  /** Phase 12 drops its live Google Drive snapshot controls straight into this slot. */
  children?: ReactNode;
}

export function DriveBackupSlot({ children }: DriveBackupSlotProps) {
  if (children !== undefined) {
    return <>{children}</>;
  }

  return (
    <div
      data-slot="phase-12-drive-backup"
      className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] p-5"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)]">
          <HardDriveIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Google Drive Snapshots (Layer 2)
          </h3>
          <p className="mt-1 max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
            Reserved for Phase 12: 1-tap encrypted snapshots inside your visible{' '}
            <span translate="no" className="font-medium text-[var(--text-secondary)]">
              FinPulse Backups
            </span>{' '}
            folder using Google’s{' '}
            <code translate="no" className="font-mono text-[var(--text-secondary)]">
              drive.file
            </code>{' '}
            scope. Manual local backups below work 100% offline today.
          </p>
        </div>
      </div>
    </div>
  );
}
