import { isValidTimeZone } from '../../../shared/calendar';
import type { AppPreferences } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox } from '../../sync/outbox';
import { upsertAppPreferences } from '../transactions/transaction-service';

export const COMMON_TIMEZONES = [
  'Asia/Dhaka',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Kuala_Lumpur',
  'Europe/London',
  'America/New_York',
  'UTC',
] as const;

export interface DisplayPreferencesPatch {
  currencySymbol?: string;
  groupingMode?: AppPreferences['groupingMode'];
  hideWholeDecimals?: boolean;
  timezone?: string;
}

export async function updateDisplayPreferences(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  patch: DisplayPreferencesPatch,
): Promise<AppPreferences> {
  const sanitized: DisplayPreferencesPatch = {};

  if (patch.currencySymbol !== undefined) {
    const trimmed = patch.currencySymbol.trim();
    if (trimmed.length === 0 || trimmed.length > 8) {
      throw new Error('Currency symbol must be 1 to 8 characters.');
    }
    sanitized.currencySymbol = trimmed;
  }

  if (patch.groupingMode !== undefined) {
    sanitized.groupingMode = patch.groupingMode;
  }

  if (patch.hideWholeDecimals !== undefined) {
    sanitized.hideWholeDecimals = patch.hideWholeDecimals;
  }

  if (patch.timezone !== undefined) {
    const trimmed = patch.timezone.trim();
    if (!isValidTimeZone(trimmed)) {
      throw new Error('Enter a valid IANA timezone (for example: Asia/Dhaka).');
    }
    sanitized.timezone = trimmed;
  }

  return upsertAppPreferences(outbox, db, sanitized);
}
