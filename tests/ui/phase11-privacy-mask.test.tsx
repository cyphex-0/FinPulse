import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BackupPreviewSummary } from '../../src/shared/backup';
import { formatLocalDateDisplay } from '../../src/client/components/date-format';
import { BackupPreviewPanel } from '../../src/client/features/backup/BackupsView';
import { DriveBackupSlot } from '../../src/client/features/backup/DriveBackupSlot';
import { PinLockOverlayView } from '../../src/client/features/security/PinLockOverlay';
import {
  PrivacyMaskContext,
  type PrivacyMaskContextValue,
} from '../../src/client/privacy/privacy-context';

function makeMaskedPrivacyValue(): PrivacyMaskContextValue {
  return {
    state: { isMasked: true },
    actions: {
      setMasked: vi.fn(),
      toggle: vi.fn(),
    },
    meta: { maskPlaceholder: '****' },
  };
}

describe('Phase 11 SSR privacy & isolation audit (Seam 5)', () => {
  it('PinLockOverlayView exposes zero financial amounts, emails, or balances when locked', () => {
    const html = renderToStaticMarkup(
      <PrivacyMaskContext value={makeMaskedPrivacyValue()}>
        <PinLockOverlayView
          isOnline={true}
          cooldownRemainingSeconds={0}
          error={null}
          busy={false}
          recoveryOpen={false}
          recoveryError={null}
          onUnlock={vi.fn()}
          onToggleRecovery={vi.fn()}
          onGoogleCredential={vi.fn()}
        />
      </PrivacyMaskContext>,
    );
    expect(html).toContain('Workspace Locked');
    expect(html).toContain('Casual privacy lock only');
    expect(html).not.toContain('৳');
    expect(html).not.toContain('@');
  });

  it('BackupPreviewPanel displays counts, dates, and SHA-256 fingerprint with zero monetary amounts', () => {
    const preview: BackupPreviewSummary = {
      format: 'finpulse-backup',
      schemaVersion: 1,
      exportedAt: '2026-12-30T04:00:00.000Z',
      timezone: 'Asia/Dhaka',
      encrypted: true,
      sha256Checksum: 'a'.repeat(64),
      totalRecords: 12,
      activeRecords: 10,
      deletedRecords: 2,
      entityCounts: {
        appPreferences: { active: 1, deleted: 0 },
        categories: { active: 4, deleted: 0 },
        wallets: { active: 2, deleted: 0 },
        contacts: { active: 0, deleted: 0 },
        tuitionStudents: { active: 0, deleted: 0 },
        savingsGoals: { active: 0, deleted: 0 },
        monthlyGoals: { active: 0, deleted: 0 },
        recurringRules: { active: 0, deleted: 0 },
        transactions: { active: 3, deleted: 2 },
        transactionSplits: { active: 0, deleted: 0 },
        quickTemplates: { active: 0, deleted: 0 },
        recurringOccurrences: { active: 0, deleted: 0 },
        debtEntries: { active: 0, deleted: 0 },
        categoryReallocations: { active: 0, deleted: 0 },
      },
      dateRange: { earliestDate: '2026-12-01', latestDate: '2026-12-30' },
    };

    const html = renderToStaticMarkup(<BackupPreviewPanel preview={preview} />);
    expect(html).toContain('SHA-256 Integrity Verified');
    expect(html).toContain('Encrypted (AES-256-GCM)');
    expect(html).toContain(
      `${formatLocalDateDisplay('2026-12-01')} – ${formatLocalDateDisplay('2026-12-30')}`,
    );
    expect(html).not.toContain('৳');
  });

  it('DriveBackupSlot renders clean Phase 12 placeholder slot without OAuth/Drive calls', () => {
    const html = renderToStaticMarkup(<DriveBackupSlot />);
    expect(html).toContain('data-slot="phase-12-drive-backup"');
    expect(html).toContain('FinPulse Backups');
    expect(html).toContain('drive.file');
  });
});
