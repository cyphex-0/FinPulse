import { z } from 'zod';
import { localDateSchema } from '../../../shared/schema';
import type { LocalDate } from '../../../shared/calendar';
import type { FinPulseDatabase } from '../../db';
import { LOCAL_STATE_KEYS, readLocalState, writeLocalState } from '../../storage/local-state';

const dismissalsSchema = z.record(z.string().min(1), localDateSchema);

/**
 * Reads device-local reminder dismissals strictly valid for `todayLocalDate`,
 * automatically pruning prior-day entries so banners reset cleanly at midnight.
 */
export async function readActiveReminderDismissals(
  db: FinPulseDatabase,
  todayLocalDate: LocalDate,
): Promise<Record<string, LocalDate>> {
  const raw = await readLocalState(LOCAL_STATE_KEYS.reminderDismissals, dismissalsSchema, db);
  if (raw === null) {
    return {};
  }
  const active: Record<string, LocalDate> = {};
  let pruned = false;
  for (const [id, date] of Object.entries(raw)) {
    if (date === todayLocalDate) {
      active[id] = date;
    } else {
      pruned = true;
    }
  }
  if (pruned) {
    await writeLocalState(LOCAL_STATE_KEYS.reminderDismissals, active, db);
  }
  return active;
}

export async function dismissReminderForDay(
  db: FinPulseDatabase,
  reminderId: string,
  todayLocalDate: LocalDate,
): Promise<Record<string, LocalDate>> {
  const current = await readActiveReminderDismissals(db, todayLocalDate);
  const next: Record<string, LocalDate> = {
    ...current,
    [reminderId]: todayLocalDate,
  };
  await writeLocalState(LOCAL_STATE_KEYS.reminderDismissals, next, db);
  return next;
}
