import { describe, expect, it } from 'vitest';
import { SYNC_ENTITY_ORDER } from '../../src/shared/constants.ts';
import {
  clampFutureTimestamp,
  compareLww,
  decodePullToken,
  encodePullToken,
  normalizeUtcIso,
  sortPushRecordsTopologically,
  SYNC_BATCH_MAX_RECORDS_PER_CHUNK,
  SYNC_BATCH_MAX_STATEMENTS,
  SYNC_MAX_FUTURE_SKEW_MS,
  SYNC_PURGE_RETENTION_DAYS,
  SYNC_REVERSE_ENTITY_ORDER,
  syncPullQuerySchema,
  syncPurgeRequestSchema,
  syncPushRequestSchema,
  type SyncPushRecord,
} from '../../src/shared/sync.ts';

const NOW = '2026-12-29T12:00:00.000Z';
const NOW_MS = Date.parse(NOW);

function makeWallet(id: string, overrides?: Record<string, unknown>): SyncPushRecord {
  return {
    table: 'wallets',
    record: {
      id,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 0,
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 30000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
      ...overrides,
    },
  };
}

function makeCategory(id: string, parentId: string | null): SyncPushRecord {
  return {
    table: 'categories',
    record: {
      id,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 0,
      name: id,
      parentId,
      role: 'expense',
      icon: 'folder',
      color: '#64748b',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    },
  };
}

function makeTx(
  id: string,
  kind: 'transfer' | 'expense',
  linkedParentTransactionId: string | null,
): SyncPushRecord {
  return {
    table: 'transactions',
    record: {
      id,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 0,
      kind,
      date: '2026-12-29',
      occurredAt: NOW,
      totalAmountPaisa: kind === 'transfer' ? 50000 : 1500,
      walletId: 'w-cash',
      targetWalletId: kind === 'transfer' ? 'w-bkash' : null,
      linkedParentTransactionId,
      subCategoryId: kind === 'expense' ? 'cat-fees' : null,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: null,
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    },
  };
}

describe('shared sync contracts & utilities', () => {
  it('locks D1 batch ceiling, skew window, retention, and reverse entity order', () => {
    expect(SYNC_BATCH_MAX_STATEMENTS).toBe(50);
    expect(SYNC_BATCH_MAX_RECORDS_PER_CHUNK).toBe(49);
    expect(SYNC_MAX_FUTURE_SKEW_MS).toBe(300_000);
    expect(SYNC_PURGE_RETENTION_DAYS).toBe(30);
    expect([...SYNC_REVERSE_ENTITY_ORDER]).toEqual([...SYNC_ENTITY_ORDER].reverse());
  });

  it('normalizes UTC ISO timestamps to fixed 24-char millisecond precision', () => {
    expect(normalizeUtcIso('2026-12-29T12:00:00Z')).toBe('2026-12-29T12:00:00.000Z');
    expect(normalizeUtcIso('2026-12-29T12:00:00.5Z')).toBe('2026-12-29T12:00:00.500Z');
    expect(normalizeUtcIso('2026-12-29T12:00:00.12Z')).toBe('2026-12-29T12:00:00.120Z');
    expect(normalizeUtcIso('2026-12-29T12:00:00.123456Z')).toBe('2026-12-29T12:00:00.123Z');
    // Chronological order matches ASCII order (no `'Z' > '.'` bug)
    expect(
      normalizeUtcIso('2026-12-29T12:00:00Z') < normalizeUtcIso('2026-12-29T12:00:00.001Z'),
    ).toBe(true);
  });

  it('clamps future timestamps strictly beyond +5 minutes to serverNow', () => {
    const atLimit = new Date(NOW_MS + SYNC_MAX_FUTURE_SKEW_MS).toISOString();
    expect(clampFutureTimestamp(atLimit, NOW_MS)).toEqual({
      value: '2026-12-29T12:05:00.000Z',
      clamped: false,
    });

    const pastLimit = new Date(NOW_MS + SYNC_MAX_FUTURE_SKEW_MS + 1).toISOString();
    expect(clampFutureTimestamp(pastLimit, NOW_MS)).toEqual({
      value: NOW,
      clamped: true,
    });

    const past = '2026-12-28T00:00:00Z';
    expect(clampFutureTimestamp(past, NOW_MS)).toEqual({
      value: '2026-12-28T00:00:00.000Z',
      clamped: false,
    });
  });

  it('compares LWW deterministically by normalized updatedAt then ASCII deviceId', () => {
    expect(
      compareLww(
        { updatedAt: '2026-12-29T12:00:00Z', deviceId: 'dev-z' },
        { updatedAt: '2026-12-29T12:00:00.001Z', deviceId: 'dev-a' },
      ),
    ).toBe(-1);

    expect(
      compareLww(
        { updatedAt: '2026-12-29T12:00:00.500Z', deviceId: 'dev-a' },
        { updatedAt: '2026-12-29T12:00:00.5Z', deviceId: 'dev-b' },
      ),
    ).toBe(-1);

    expect(
      compareLww(
        { updatedAt: '2026-12-29T12:00:00.500Z', deviceId: 'dev-b' },
        { updatedAt: '2026-12-29T12:00:00.5Z', deviceId: 'dev-a' },
      ),
    ).toBe(1);

    expect(
      compareLww(
        { updatedAt: '2026-12-29T12:00:00Z', deviceId: 'dev-a' },
        { updatedAt: '2026-12-29T12:00:00.000Z', deviceId: 'dev-a' },
      ),
    ).toBe(0);
  });

  it('sorts shuffled multi-table pushes parent-before-child and isolates cycles', () => {
    const items: SyncPushRecord[] = [
      makeTx('tx-fee-2', 'expense', 'tx-fee-1'),
      makeTx('tx-fee-1', 'expense', 'tx-transfer'),
      makeTx('tx-transfer', 'transfer', null),
      {
        table: 'categoryReallocations',
        record: {
          id: 'realloc-1',
          createdAt: NOW,
          updatedAt: NOW,
          deletedAt: null,
          deviceId: 'dev-a',
          syncSeq: 0,
          monthKey: '2026-12',
          fromSubCategoryId: 'cat-sub',
          toSubCategoryId: 'cat-fees',
          amountPaisa: 10000,
          note: null,
        },
      },
      makeCategory('cat-sub', 'cat-parent'),
      makeCategory('cat-parent', null),
      makeCategory('cat-self-cycle', 'cat-self-cycle'),
      makeTx('tx-cycle-a', 'expense', 'tx-cycle-b'),
      makeTx('tx-cycle-b', 'expense', 'tx-cycle-a'),
      makeWallet('w-cash'),
    ];

    const result = sortPushRecordsTopologically(items);
    const orderedKeys = result.sorted.map((r) => `${r.table}:${r.record.id}`);
    expect(orderedKeys).toEqual([
      'categories:cat-parent',
      'categories:cat-sub',
      'wallets:w-cash',
      'transactions:tx-transfer',
      'transactions:tx-fee-1',
      'transactions:tx-fee-2',
      'categoryReallocations:realloc-1',
    ]);
    expect(result.cycles.map((c) => `${c.table}:${c.record.id}`).sort()).toEqual([
      'categories:cat-self-cycle',
      'transactions:tx-cycle-a',
      'transactions:tx-cycle-b',
    ]);
  });

  it('round-trips pull continuation tokens (incl. UTF-8 IDs) and rejects tampered tokens', () => {
    const token = {
      fromSeq: 10,
      snapshotSeq: 25,
      tableIndex: 8,
      lastSeq: 12,
      lastId: 'tx-মানিব্যাগ-1',
    };
    const encoded = encodePullToken(token);
    expect(decodePullToken(encoded)).toEqual(token);

    expect(decodePullToken('not-valid-token!!!')).toBeNull();
    // Invalid tableIndex out of bounds
    const badTable = encodePullToken({ ...token, tableIndex: 99 });
    expect(decodePullToken(badTable)).toBeNull();
    // lastSeq exceeding snapshotSeq
    const badRange = encodePullToken({ ...token, lastSeq: 30 });
    expect(decodePullToken(badRange)).toBeNull();
  });

  it('validates push/pull/purge schemas strictly with Zod v4', () => {
    expect(
      syncPushRequestSchema.safeParse({
        records: [makeWallet('w-cash')],
      }).success,
    ).toBe(true);

    // Rejects floating-point paisa
    expect(
      syncPushRequestSchema.safeParse({
        records: [makeWallet('w-bad', { openingBalancePaisa: 12.5 })],
      }).success,
    ).toBe(false);

    // Rejects purge retention under 30 days
    expect(syncPurgeRequestSchema.safeParse({ retentionDays: 29 }).success).toBe(false);
    expect(syncPurgeRequestSchema.safeParse({ retentionDays: 30 }).success).toBe(true);
    expect(syncPurgeRequestSchema.safeParse({}).success).toBe(true);

    // Pull query defaults and bounds
    const q = syncPullQuerySchema.safeParse({ sinceSeq: '5', limit: '200' });
    expect(q.success).toBe(true);
    if (q.success) {
      expect(q.data.sinceSeq).toBe(5);
      expect(q.data.limit).toBe(200);
    }
    expect(syncPullQuerySchema.safeParse({ sinceSeq: '-1' }).success).toBe(false);
    expect(syncPullQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
  });
});
