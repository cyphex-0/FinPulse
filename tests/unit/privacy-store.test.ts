import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createFinPulseDb } from '../../src/client/db/index.ts';
import {
  PRIVACY_MASK_TEXT,
  createPrivacyStore,
  formatMaskedAmount,
  formatSafeDocumentTitle,
} from '../../src/client/privacy/privacy-store.ts';
import {
  LOCAL_STATE_KEYS,
  readLocalState,
  writeLocalState,
} from '../../src/client/storage/local-state.ts';

describe('Privacy Mask store & masked formatting primitives', () => {
  it('masks positive, negative, and lakh/crore BDT amounts as **** without leaking digits', () => {
    expect(formatMaskedAmount(1250000, false)).toBe('৳12,500');
    expect(formatMaskedAmount(1250000, true)).toBe(PRIVACY_MASK_TEXT);

    expect(formatMaskedAmount(-123450, false)).toBe('-৳1,234.50');
    expect(formatMaskedAmount(-123450, true)).toBe('****');

    expect(formatMaskedAmount(12500000, false, { grouping: 'lakh_crore' })).toBe('৳1,25,000');
    expect(formatMaskedAmount(12500000, true, { grouping: 'lakh_crore' })).toBe('****');
  });

  it('masks optional monetary figures in browser document titles', () => {
    expect(formatSafeDocumentTitle('Home · FinPulse', { isMasked: true })).toBe('Home · FinPulse');
    expect(
      formatSafeDocumentTitle('Home · FinPulse', { isMasked: false, amountPaisa: 50000 }),
    ).toBe('Home · FinPulse — ৳500');
    expect(formatSafeDocumentTitle('Home · FinPulse', { isMasked: true, amountPaisa: 50000 })).toBe(
      'Home · FinPulse — ****',
    );
  });

  it('persists privacy mask state across Dexie reopen and notifies subscribers', async () => {
    const idb = new IDBFactory();
    const dbName = 'finpulse-privacy-test';
    const db1 = createFinPulseDb(dbName, { indexedDB: idb, IDBKeyRange });
    const writeMirror = vi.fn();
    let mirror = false;
    let pendingPersist: Promise<void> = Promise.resolve();

    const store = createPrivacyStore({
      readInitial: () => mirror,
      writeMirror: (masked) => {
        mirror = masked;
        writeMirror(masked);
      },
      persistAsync: (masked) => {
        pendingPersist = writeLocalState(LOCAL_STATE_KEYS.privacyMaskEnabled, masked, db1);
        return pendingPersist;
      },
    });

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.getState()).toBe(false);
    expect(store.toggle()).toBe(true);
    expect(listener).toHaveBeenCalledWith(true);
    expect(writeMirror).toHaveBeenCalledWith(true);

    // Await the actual Dexie write promise before closing and reopening fake IndexedDB.
    await pendingPersist;
    db1.close();

    const db2 = createFinPulseDb(dbName, { indexedDB: idb, IDBKeyRange });
    const persisted = await readLocalState(LOCAL_STATE_KEYS.privacyMaskEnabled, z.boolean(), db2);
    expect(persisted).toBe(true);
    db2.close();

    unsubscribe();
    store.setMasked(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
