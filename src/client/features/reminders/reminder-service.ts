import type { AppPreferences } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox } from '../../sync/outbox';
import { upsertAppPreferences } from '../transactions/transaction-service';
import type { ReminderPreferencesSubset } from './reminder-engine';

const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export async function updateReminderPreferences(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  patch: Partial<ReminderPreferencesSubset>,
): Promise<AppPreferences> {
  if (patch.dailyCheckInTime !== undefined && !HHMM_RE.test(patch.dailyCheckInTime)) {
    throw new Error('Daily check-in time must use HH:MM (24-hour) format.');
  }
  if (patch.upcomingBillReminderDays !== undefined) {
    if (
      !Number.isInteger(patch.upcomingBillReminderDays) ||
      patch.upcomingBillReminderDays < 0 ||
      patch.upcomingBillReminderDays > 30
    ) {
      throw new Error('Upcoming bill lead days must be a whole number from 0 to 30.');
    }
  }
  return upsertAppPreferences(outbox, db, patch);
}
