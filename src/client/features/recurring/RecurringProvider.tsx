import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCategories, useRecurringRules, useWallets } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useUndoToast } from '../transactions/undo-toast-context';
import {
  RecurringContext,
  type MarkBillPaidOptions,
  type RecurringContextValue,
  type RecurringDrawerMode,
} from './recurring-context';
import {
  CreateRecurringRuleDrawer,
  EditRecurringRuleDrawer,
  MarkBillPaidDrawer,
} from './RecurringDrawers';
import {
  materializeRecurringOccurrences,
  registerRecurringLifecycleHooks,
  undoAutoDeductOccurrences,
} from './recurring-service';

export function RecurringProvider({ children }: { children: ReactNode }) {
  const {
    state: { monthKey },
  } = useMonth();
  const { todayLocalDate, timeZone } = usePreferences();
  const { data: rules, isLoaded: rulesLoaded } = useRecurringRules();
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const { showUndoToast } = useUndoToast();

  const [mode, setMode] = useState<RecurringDrawerMode>({ kind: 'closed' });
  const [isMaterializing, setIsMaterializing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = registerRecurringLifecycleHooks(getAppDb(), getDefaultSyncOutbox());
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const triggerMaterialize = useCallback(
    async (ruleId?: string) => {
      if (mountedRef.current) {
        setIsMaterializing(true);
      }
      try {
        const res = await materializeRecurringOccurrences(getDefaultSyncOutbox(), getAppDb(), {
          todayLocalDate,
          timeZone,
          viewMonthKey: monthKey,
          ...(ruleId !== undefined ? { ruleId } : {}),
        });
        if (!mountedRef.current) {
          return;
        }
        if (res.autoDeducted.length > 0) {
          const occIds = res.autoDeducted.map((item) => item.occurrence.id);
          const count = res.autoDeducted.length;
          const label =
            count === 1
              ? `Auto-deducted “${res.autoDeducted[0]?.rule.title ?? 'bill'}” on due date`
              : `Auto-deducted ${String(count)} recurring bills on due date`;
          showUndoToast({
            message: label,
            undoLabel: count === 1 ? 'Undo & Skip' : 'Undo & Skip All',
            onUndo: async () => {
              await undoAutoDeductOccurrences(getDefaultSyncOutbox(), getAppDb(), occIds);
            },
          });
        }
      } finally {
        if (mountedRef.current) {
          setIsMaterializing(false);
        }
      }
    },
    [todayLocalDate, timeZone, monthKey, showUndoToast],
  );

  // Key on active rule configuration + date/month so edits/resumes re-materialize without loops.
  const rulesSignature = useMemo(
    () =>
      rules
        .map(
          (r) =>
            `${r.id}:${r.updatedAt}:${r.isPaused ? 'p' : 'a'}:${r.mode}:${r.frequency}:${String(r.dueDay)}:${r.anchorDate}`,
        )
        .join('|'),
    [rules],
  );

  useEffect(() => {
    if (!rulesLoaded || rules.length === 0) {
      return;
    }
    void triggerMaterialize().catch(() => {
      // Materialization failures surface on the next manual bill action or retry.
    });
  }, [rulesLoaded, rules.length, rulesSignature, triggerMaterialize]);

  const openNewRule = useCallback(() => {
    setMode({ kind: 'create_rule' });
  }, []);

  const openEditRule = useCallback((ruleId: string) => {
    setMode({ kind: 'edit_rule', ruleId });
  }, []);

  const openMarkBillPaid = useCallback((bill: MarkBillPaidOptions) => {
    setMode({ kind: 'mark_paid', bill });
  }, []);

  const closeDrawer = useCallback(() => {
    setMode({ kind: 'closed' });
  }, []);

  const value = useMemo<RecurringContextValue>(
    () => ({
      state: { mode },
      actions: {
        openNewRule,
        openEditRule,
        openMarkBillPaid,
        closeDrawer,
        triggerMaterialize,
      },
      meta: { isMaterializing },
    }),
    [
      mode,
      openNewRule,
      openEditRule,
      openMarkBillPaid,
      closeDrawer,
      triggerMaterialize,
      isMaterializing,
    ],
  );

  const editRule =
    mode.kind === 'edit_rule'
      ? rules.find((r) => r.id === mode.ruleId && r.deletedAt === null)
      : undefined;

  return (
    <RecurringContext value={value}>
      {children}
      {mode.kind === 'create_rule' ? (
        <CreateRecurringRuleDrawer
          wallets={wallets}
          categories={categories}
          onSaved={(ruleId) => {
            void triggerMaterialize(ruleId).catch(() => undefined);
          }}
          onClose={closeDrawer}
        />
      ) : mode.kind === 'edit_rule' && editRule !== undefined ? (
        <EditRecurringRuleDrawer
          key={editRule.id}
          rule={editRule}
          wallets={wallets}
          categories={categories}
          onSaved={(ruleId) => {
            void triggerMaterialize(ruleId).catch(() => undefined);
          }}
          onClose={closeDrawer}
        />
      ) : mode.kind === 'mark_paid' ? (
        <MarkBillPaidDrawer
          key={`${mode.bill.ruleId}:${mode.bill.cycleKey}`}
          bill={mode.bill}
          wallets={wallets}
          onClose={closeDrawer}
        />
      ) : null}
    </RecurringContext>
  );
}
