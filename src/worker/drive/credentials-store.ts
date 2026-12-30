import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { DRIVE_BACKUP_FOLDER_NAME, type DriveStatusResponse } from '../../shared/drive';
import { driveCredentials } from '../db/schema';

export type DriveCredentialRow = typeof driveCredentials.$inferSelect;

export const DRIVE_CURRENT_KEY_VERSION = 1 as const;

export async function getDriveCredentialRow(db: D1Database): Promise<DriveCredentialRow | null> {
  const orm = drizzle(db);
  const rows = await orm.select().from(driveCredentials).where(eq(driveCredentials.id, 1)).limit(1);
  return rows[0] ?? null;
}

export async function upsertDriveCredential(
  db: D1Database,
  input: {
    encryptedRefreshToken: string;
    encryptionIv: string;
    keyVersion: number;
    scope: string;
    nowIso: string;
  },
): Promise<DriveCredentialRow> {
  const orm = drizzle(db);
  const rows = await orm
    .insert(driveCredentials)
    .values({
      id: 1,
      encryptedRefreshToken: input.encryptedRefreshToken,
      encryptionIv: input.encryptionIv,
      keyVersion: input.keyVersion,
      scope: input.scope,
      driveFolderId: null,
      lastBackupAt: null,
      lastBackupFileId: null,
      lastBackupChecksum: null,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
    })
    .onConflictDoUpdate({
      target: driveCredentials.id,
      set: {
        encryptedRefreshToken: input.encryptedRefreshToken,
        encryptionIv: input.encryptionIv,
        keyVersion: input.keyVersion,
        scope: input.scope,
        updatedAt: input.nowIso,
      },
    })
    .returning();

  const updated = rows[0];
  if (updated === undefined) {
    throw new Error('Failed to persist Drive credential row.');
  }
  return updated;
}

export async function updateDriveFolderId(
  db: D1Database,
  folderId: string | null,
  nowIso: string,
): Promise<void> {
  const orm = drizzle(db);
  await orm
    .update(driveCredentials)
    .set({
      driveFolderId: folderId,
      updatedAt: nowIso,
    })
    .where(eq(driveCredentials.id, 1));
}

export async function updateLastDriveBackup(
  db: D1Database,
  input: {
    folderId: string;
    fileId: string;
    checksum: string;
    backedUpAt: string;
    nowIso: string;
  },
): Promise<DriveCredentialRow | null> {
  const orm = drizzle(db);
  await orm
    .update(driveCredentials)
    .set({
      driveFolderId: input.folderId,
      lastBackupAt: input.backedUpAt,
      lastBackupFileId: input.fileId,
      lastBackupChecksum: input.checksum,
      updatedAt: input.nowIso,
    })
    .where(eq(driveCredentials.id, 1));
  return getDriveCredentialRow(db);
}

export async function deleteDriveCredential(db: D1Database): Promise<void> {
  const orm = drizzle(db);
  await orm.delete(driveCredentials).where(eq(driveCredentials.id, 1));
}

/**
 * Strictly whitelisted client-facing status projection.
 * Encrypted refresh token, IV, and key version are NEVER serialized.
 */
export function toPublicDriveStatus(
  row: DriveCredentialRow | null,
  configured: boolean,
): DriveStatusResponse {
  if (row === null) {
    return {
      configured,
      connected: false,
      folderName: DRIVE_BACKUP_FOLDER_NAME,
      lastBackupAt: null,
      lastBackupFileId: null,
      lastBackupChecksum: null,
      scope: null,
    };
  }
  return {
    configured,
    connected: true,
    folderName: DRIVE_BACKUP_FOLDER_NAME,
    lastBackupAt: row.lastBackupAt,
    lastBackupFileId: row.lastBackupFileId,
    lastBackupChecksum: row.lastBackupChecksum,
    scope: row.scope,
  };
}
