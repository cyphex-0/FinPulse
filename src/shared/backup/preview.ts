import type { LocalDate } from '../calendar';
import { SYNC_ENTITY_ORDER, type SyncEntityName } from '../constants';
import type { SyncedSnapshotV1 } from '../schema';

export interface EntityCountSummary {
  active: number;
  deleted: number;
}

export interface BackupPreviewSummary {
  format: 'finpulse-backup';
  schemaVersion: number;
  exportedAt: string;
  timezone: string;
  encrypted: boolean;
  sha256Checksum: string;
  totalRecords: number;
  activeRecords: number;
  deletedRecords: number;
  entityCounts: Record<SyncEntityName, EntityCountSummary>;
  dateRange: {
    earliestDate: LocalDate | null;
    latestDate: LocalDate | null;
  };
}

/**
 * Pure backup preview metadata (counts + date range only — zero monetary amounts leaked).
 */
export function buildBackupPreview(
  meta: {
    format: 'finpulse-backup';
    schemaVersion: number;
    exportedAt: string;
    timezone: string;
    encrypted: boolean;
    sha256Checksum: string;
  },
  snapshot: SyncedSnapshotV1,
): BackupPreviewSummary {
  const entityCounts = {} as Record<SyncEntityName, EntityCountSummary>;
  let activeRecords = 0;
  let deletedRecords = 0;

  for (const entity of SYNC_ENTITY_ORDER) {
    const rows = snapshot[entity];
    let active = 0;
    let deleted = 0;
    for (const row of rows) {
      if (row.deletedAt === null) {
        active += 1;
      } else {
        deleted += 1;
      }
    }
    entityCounts[entity] = { active, deleted };
    activeRecords += active;
    deletedRecords += deleted;
  }

  let earliestDate: LocalDate | null = null;
  let latestDate: LocalDate | null = null;
  for (const tx of snapshot.transactions) {
    if (tx.deletedAt !== null) {
      continue;
    }
    if (earliestDate === null || tx.date < earliestDate) {
      earliestDate = tx.date;
    }
    if (latestDate === null || tx.date > latestDate) {
      latestDate = tx.date;
    }
  }

  return {
    format: meta.format,
    schemaVersion: meta.schemaVersion,
    exportedAt: meta.exportedAt,
    timezone: meta.timezone,
    encrypted: meta.encrypted,
    sha256Checksum: meta.sha256Checksum,
    totalRecords: activeRecords + deletedRecords,
    activeRecords,
    deletedRecords,
    entityCounts,
    dateRange: {
      earliestDate,
      latestDate,
    },
  };
}
