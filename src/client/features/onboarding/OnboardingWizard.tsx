import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { addPaisa, sumPaisa } from '../../../shared/money';
import type { MonthKey } from '../../../shared/calendar';
import { GENERAL_SUBCATEGORY_NAME } from '../../../shared/constants';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { EntityBadge } from '../../components/EntityIcons';
import { CheckIcon, PlusIcon, TrashIcon, XIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { popOverlay, pushOverlay } from '../../components/overlay-stack';
import { getAppDb, getOrCreateDeviceId } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useTheme } from '../../theme/theme-context';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
  type OnboardingCategoryDraft,
  type OnboardingOldReceivableDraft,
  type OnboardingTuitionDraft,
  type OnboardingWalletDraft,
} from './onboarding-service';

interface EditableWalletRow extends OnboardingWalletDraft {
  openingText: string;
}

interface EditableTuitionRow {
  localKey: string;
  name: string;
  feeText: string;
  expectedSalaryDay: string;
  defaultWalletId: string;
}

interface EditableReceivableRow {
  localKey: string;
  contactName: string;
  amountText: string;
  dueDate: string;
  note: string;
}

const STEP_LABELS = ['Starting Wallets', 'Categories', 'Monthly Goals', 'Optional Setup'] as const;

export function OnboardingWizard({
  currentMonthKey,
  currentMonthLabel,
  onSkip,
  onComplete,
}: {
  currentMonthKey: MonthKey;
  currentMonthLabel: string;
  onSkip: () => void;
  onComplete: () => void;
}) {
  const {
    state: { preference: currentTheme },
  } = useTheme();
  const headingId = useId();
  const overlayId = useId();

  useEffect(() => {
    pushOverlay(overlayId);
    return () => {
      popOverlay(overlayId);
    };
  }, [overlayId]);

  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [wallets, setWallets] = useState<EditableWalletRow[]>([]);
  const [categories, setCategories] = useState<OnboardingCategoryDraft[]>([]);
  const [loadedDraft, setLoadedDraft] = useState(false);

  const [spendingLimitText, setSpendingLimitText] = useState('');
  const [savingsTargetText, setSavingsTargetText] = useState('');

  const [tuitions, setTuitions] = useState<EditableTuitionRow[]>([]);
  const [receivables, setReceivables] = useState<EditableReceivableRow[]>([]);

  const [newSubParentId, setNewSubParentId] = useState('');
  const [newSubName, setNewSubName] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let active = true;
    void getOrCreateDeviceId(getAppDb()).then((deviceId) => {
      if (!active) {
        return;
      }
      const starter = buildStarterOnboardingDraft({
        currentMonthKey,
        deviceId,
      });
      setWallets(
        starter.wallets.map((w) => ({
          ...w,
          openingText:
            w.openingBalancePaisa === 0 ? '' : formatPaisaForInput(w.openingBalancePaisa),
        })),
      );
      setCategories(starter.categories);
      setLoadedDraft(true);
    });
    return () => {
      active = false;
    };
  }, [currentMonthKey]);

  const parsedWallets = useMemo(() => {
    return wallets.map((w) => {
      const parsed = parseAmountInputText(w.openingText, {
        allowNegative: true,
        allowEmpty: true,
        allowZero: true,
      });
      return {
        ...w,
        parsedPaisa: parsed.paisa ?? 0,
        parseError: parsed.error,
      };
    });
  }, [wallets]);

  const previewRolloverPaisa = useMemo(
    () => sumPaisa(parsedWallets.filter((w) => w.isOnBudget).map((w) => w.parsedPaisa)),
    [parsedWallets],
  );
  const previewOpeningSavingsPaisa = useMemo(
    () =>
      sumPaisa(
        parsedWallets
          .filter((w) => !w.isOnBudget && w.containerType === 'savings')
          .map((w) => w.parsedPaisa),
      ),
    [parsedWallets],
  );
  const previewOpeningInvestPaisa = useMemo(
    () =>
      sumPaisa(
        parsedWallets
          .filter((w) => !w.isOnBudget && w.containerType === 'investment')
          .map((w) => w.parsedPaisa),
      ),
    [parsedWallets],
  );
  const previewTotalWealthPaisa = addPaisa(previewOpeningSavingsPaisa, previewOpeningInvestPaisa);

  const parentCategories = useMemo(
    () => categories.filter((c) => c.parentId === null),
    [categories],
  );

  const validateStep1 = (): string | null => {
    if (wallets.length === 0) {
      return 'Add at least one wallet to continue.';
    }
    for (const w of parsedWallets) {
      if (w.name.trim().length === 0) {
        return 'Every wallet needs a name.';
      }
      if (w.parseError !== null) {
        return `${w.name}: ${w.parseError}`;
      }
    }
    return null;
  };

  const handleNext = () => {
    setError(null);
    if (step === 0) {
      const err = validateStep1();
      if (err !== null) {
        setError(err);
        return;
      }
      // Keep any starter tuition wallet references synchronized with Step 1 IDs.
      const validIds = new Set(wallets.map((w) => w.id));
      const fallbackId = wallets.find((w) => w.isDefault)?.id ?? wallets[0]?.id ?? '';
      setTuitions((prev) =>
        prev.map((t) => ({
          ...t,
          defaultWalletId: validIds.has(t.defaultWalletId) ? t.defaultWalletId : fallbackId,
        })),
      );
      setStep(1);
      return;
    }
    if (step === 1) {
      setStep(2);
      return;
    }
    if (step === 2) {
      const lim = parseAmountInputText(spendingLimitText, { allowEmpty: true, allowZero: true });
      if (lim.error !== null) {
        setError(`Max Spending Limit: ${lim.error}`);
        return;
      }
      const tgt = parseAmountInputText(savingsTargetText, { allowEmpty: true, allowZero: true });
      if (tgt.error !== null) {
        setError(`Savings Target: ${tgt.error}`);
        return;
      }
      setStep(3);
    }
  };

  const handleFinish = (skipOptionals: boolean) => {
    if (submittingRef.current) {
      return;
    }
    setError(null);

    const step1Err = validateStep1();
    if (step1Err !== null) {
      setStep(0);
      setError(step1Err);
      return;
    }

    const limitParsed = parseAmountInputText(spendingLimitText, {
      allowEmpty: true,
      allowZero: true,
    });
    if (limitParsed.error !== null) {
      setStep(2);
      setError(`Max Spending Limit: ${limitParsed.error}`);
      return;
    }
    const targetParsed = parseAmountInputText(savingsTargetText, {
      allowEmpty: true,
      allowZero: true,
    });
    if (targetParsed.error !== null) {
      setStep(2);
      setError(`Savings Target: ${targetParsed.error}`);
      return;
    }

    const walletIdSet = new Set(wallets.map((w) => w.id));
    const tuitionDrafts: OnboardingTuitionDraft[] = [];
    const receivableDrafts: OnboardingOldReceivableDraft[] = [];

    if (!skipOptionals) {
      for (const t of tuitions) {
        if (t.name.trim().length === 0 && t.feeText.trim().length === 0) {
          continue;
        }
        const feeParsed = parseAmountInputText(t.feeText, { allowZero: false });
        if (feeParsed.error !== null || feeParsed.paisa === null) {
          setError(`Tuition "${t.name || 'Student'}": ${feeParsed.error ?? 'Enter a fee amount.'}`);
          return;
        }
        const salaryDay = Number.parseInt(t.expectedSalaryDay, 10);
        if (!Number.isInteger(salaryDay) || salaryDay < 1 || salaryDay > 31) {
          setError(`Tuition "${t.name || 'Student'}": Expected salary day must be 1–31.`);
          return;
        }
        const chosenWalletId =
          t.defaultWalletId.length > 0 && walletIdSet.has(t.defaultWalletId)
            ? t.defaultWalletId
            : null;
        tuitionDrafts.push({
          name: t.name.trim(),
          monthlyFeePaisa: feeParsed.paisa,
          expectedSalaryDay: salaryDay,
          defaultWalletId: chosenWalletId,
        });
      }

      for (const r of receivables) {
        if (r.contactName.trim().length === 0 && r.amountText.trim().length === 0) {
          continue;
        }
        const amtParsed = parseAmountInputText(r.amountText, { allowZero: false });
        if (amtParsed.error !== null || amtParsed.paisa === null) {
          setError(
            `Receivable "${r.contactName || 'Contact'}": ${amtParsed.error ?? 'Enter an amount.'}`,
          );
          return;
        }
        receivableDrafts.push({
          contactName: r.contactName.trim(),
          amountPaisa: amtParsed.paisa,
          dueDate: r.dueDate.trim().length > 0 ? r.dueDate.trim() : null,
          note: r.note.trim().length > 0 ? r.note.trim() : null,
        });
      }
    }

    const finalWallets: OnboardingWalletDraft[] = parsedWallets.map((w) => ({
      id: w.id,
      name: w.name,
      icon: w.icon,
      color: w.color,
      isOnBudget: w.isOnBudget,
      containerType: w.isOnBudget
        ? 'spending'
        : w.containerType === 'investment'
          ? 'investment'
          : 'savings',
      isDefault: w.isDefault,
      openingBalancePaisa: w.parsedPaisa,
      openingEffectiveDate: w.openingEffectiveDate,
    }));

    submittingRef.current = true;
    setBusy(true);
    void completeOnboarding(getDefaultSyncOutbox(), getAppDb(), {
      currentMonthKey,
      theme: currentTheme,
      wallets: finalWallets,
      categories,
      monthlyGoal: {
        baseSpendingLimitPaisa: limitParsed.paisa,
        savingsTargetPaisa: targetParsed.paisa,
      },
      tuitionStudents: tuitionDrafts,
      oldReceivables: receivableDrafts,
    })
      .then(() => {
        onComplete();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to finish setup.');
      })
      .finally(() => {
        submittingRef.current = false;
        setBusy(false);
      });
  };

  const addWalletRow = () => {
    setWallets((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        name: '',
        icon: 'landmark',
        color: '#0ea5e9',
        isOnBudget: true,
        containerType: 'spending',
        isDefault: prev.length === 0,
        openingBalancePaisa: 0,
        openingEffectiveDate: `${currentMonthKey}-01`,
        openingText: '',
      },
    ]);
  };

  const addCustomSubCategory = () => {
    const trimmed = newSubName.trim();
    const effectiveParentId = newSubParentId || (parentCategories[0]?.id ?? '');
    if (trimmed.length === 0 || effectiveParentId.length === 0) {
      return;
    }
    const parent = categories.find((c) => c.id === effectiveParentId && c.parentId === null);
    if (!parent) {
      return;
    }
    setCategories((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        parentId: parent.id,
        name: trimmed,
        role: parent.role,
        icon: 'circle',
        color: parent.color,
        sortOrder: prev.filter((c) => c.parentId === parent.id).length,
        monthlyCapPaisa: null,
        pinToHome: false,
        included: true,
      },
    ]);
    setNewSubName('');
  };

  if (!loadedDraft) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--surface-canvas)] p-6 text-sm text-[var(--text-muted)]"
      >
        Preparing your workspace…
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      className="fp-overlay-scroll fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[var(--surface-canvas)] px-4 py-6 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-6"
    >
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-start gap-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1
              id={headingId}
              className="text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl"
            >
              Set Up FinPulse
            </h1>
            <p className="mt-1 text-xs text-[var(--text-muted)] sm:text-sm">
              Step {step + 1} of 4 · {STEP_LABELS[step]} — takes about 1 minute and syncs offline.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onSkip}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <span>Skip</span>
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
          {STEP_LABELS.map((label, idx) => (
            <div
              key={label}
              className={`h-1.5 rounded-full transition-colors ${
                idx <= step ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
              }`}
            />
          ))}
        </div>

        {/* Main Card */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 sm:p-6">
          {step === 0 ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Opening Balances
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Enter what you hold right now. Opening balances seed Month 1 Rollover and Total
                  Wealth without inflating Income or Monthly Savings.
                </p>
              </div>

              <div className="space-y-3">
                {wallets.map((wallet, idx) => (
                  <div
                    key={wallet.id}
                    className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <EntityBadge icon={wallet.icon} color={wallet.color} size="sm" />
                        <div className="min-w-0 flex-1">
                          <label htmlFor={`ob-w-name-${wallet.id}`} className="sr-only">
                            Wallet {idx + 1} name
                          </label>
                          <input
                            id={`ob-w-name-${wallet.id}`}
                            name={`walletName-${String(idx)}`}
                            type="text"
                            autoComplete="off"
                            value={wallet.name}
                            onChange={(event) => {
                              const nextName = event.target.value;
                              setWallets((prev) =>
                                prev.map((item) =>
                                  item.id === wallet.id ? { ...item, name: nextName } : item,
                                ),
                              );
                            }}
                            placeholder="Wallet name…"
                            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-sm font-medium text-[var(--text-primary)]"
                          />
                        </div>
                      </div>
                      {wallets.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setWallets((prev) => {
                              const filtered = prev.filter((item) => item.id !== wallet.id);
                              if (!filtered.some((item) => item.isDefault) && filtered[0]) {
                                filtered[0] = { ...filtered[0], isDefault: true };
                              }
                              return filtered;
                            });
                          }}
                          aria-label={`Remove ${wallet.name || 'wallet'}`}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <AmountInput
                        id={`ob-w-bal-${wallet.id}`}
                        name={`walletBalance-${String(idx)}`}
                        label="Opening Balance"
                        value={wallet.openingText}
                        allowNegative
                        allowEmpty
                        allowZero
                        placeholder="0…"
                        onChange={(next) => {
                          setWallets((prev) =>
                            prev.map((item) =>
                              item.id === wallet.id ? { ...item, openingText: next } : item,
                            ),
                          );
                        }}
                      />
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`ob-w-date-${wallet.id}`}
                          className="block text-xs font-medium text-[var(--text-secondary)]"
                        >
                          Effective Date
                        </label>
                        <input
                          id={`ob-w-date-${wallet.id}`}
                          name={`walletDate-${String(idx)}`}
                          type="date"
                          value={wallet.openingEffectiveDate}
                          onChange={(event) => {
                            const nextDate = event.target.value;
                            setWallets((prev) =>
                              prev.map((item) =>
                                item.id === wallet.id
                                  ? { ...item, openingEffectiveDate: nextDate }
                                  : item,
                              ),
                            );
                          }}
                          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <label htmlFor={`ob-w-type-${wallet.id}`} className="sr-only">
                          Wallet type
                        </label>
                        <select
                          id={`ob-w-type-${wallet.id}`}
                          name={`walletType-${String(idx)}`}
                          value={
                            wallet.isOnBudget
                              ? 'on_spending'
                              : wallet.containerType === 'investment'
                                ? 'off_investment'
                                : 'off_savings'
                          }
                          onChange={(event) => {
                            const mode = event.target.value;
                            setWallets((prev) =>
                              prev.map((item) => {
                                if (item.id !== wallet.id) {
                                  return item;
                                }
                                if (mode === 'on_spending') {
                                  return { ...item, isOnBudget: true, containerType: 'spending' };
                                }
                                if (mode === 'off_investment') {
                                  return {
                                    ...item,
                                    isOnBudget: false,
                                    containerType: 'investment',
                                  };
                                }
                                return { ...item, isOnBudget: false, containerType: 'savings' };
                              }),
                            );
                          }}
                          className="h-8 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 text-xs font-medium text-[var(--text-primary)]"
                        >
                          <option value="on_spending">On-Budget · Spending</option>
                          <option value="off_savings">Off-Budget · Liquid Savings</option>
                          <option value="off_investment">Off-Budget · Investment</option>
                        </select>
                      </div>

                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <input
                          type="radio"
                          name="defaultWallet"
                          checked={wallet.isDefault}
                          onChange={() => {
                            setWallets((prev) =>
                              prev.map((item) => ({ ...item, isDefault: item.id === wallet.id })),
                            );
                          }}
                          className="accent-[var(--accent)]"
                        />
                        <span>Default wallet</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={addWalletRow}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                <span>Add Another Wallet</span>
              </button>

              {/* Live Month 1 Starting Preview */}
              <div
                aria-live="polite"
                className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5 text-xs sm:grid-cols-4"
              >
                <div>
                  <span className="block text-[var(--text-muted)]">Month 1 Rollover</span>
                  <MoneyAmount
                    paisa={previewRolloverPaisa}
                    className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Total Wealth</span>
                  <MoneyAmount
                    paisa={previewTotalWealthPaisa}
                    className="mt-0.5 text-sm font-semibold text-[var(--status-emerald-fg)]"
                  />
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Month 1 Income</span>
                  <MoneyAmount
                    paisa={0}
                    className="mt-0.5 text-sm font-semibold text-[var(--text-secondary)]"
                  />
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Monthly Savings</span>
                  <MoneyAmount
                    paisa={0}
                    className="mt-0.5 text-sm font-semibold text-[var(--text-secondary)]"
                  />
                </div>
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Starter 2-Level Categories
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Toggle optional sub-categories you want right away. Each parent keeps a{' '}
                  <strong>General</strong> child, plus <strong>Fees/Charges</strong> and{' '}
                  <strong>Tuition</strong> ready for transfers and income.
                </p>
              </div>

              <div className="space-y-3">
                {parentCategories.map((parent) => {
                  const subs = categories.filter((c) => c.parentId === parent.id);
                  return (
                    <div
                      key={parent.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                        <div className="flex items-center gap-2">
                          <EntityBadge icon={parent.icon} color={parent.color} size="sm" />
                          <span className="text-sm font-semibold text-[var(--text-primary)]">
                            {parent.name}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium capitalize text-[var(--text-muted)]">
                          {parent.role.replace('_', ' / ')}
                        </span>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {subs.map((sub) => {
                          const locked = sub.name === GENERAL_SUBCATEGORY_NAME;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              disabled={locked}
                              aria-pressed={sub.included}
                              onClick={() => {
                                setCategories((prev) =>
                                  prev.map((item) =>
                                    item.id === sub.id
                                      ? { ...item, included: !item.included }
                                      : item,
                                  ),
                                );
                              }}
                              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:cursor-default ${
                                sub.included
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                                  : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-muted)] line-through'
                              }`}
                            >
                              {sub.included ? <CheckIcon className="h-3 w-3" /> : null}
                              <span>{sub.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-xl border border-dashed border-[var(--border-strong)] p-3 sm:grid-cols-[1fr_1fr_auto]">
                <select
                  aria-label="Parent category for new sub-category"
                  value={newSubParentId || (parentCategories[0]?.id ?? '')}
                  onChange={(event) => {
                    setNewSubParentId(event.target.value);
                  }}
                  className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  {parentCategories.map((p) => (
                    <option key={p.id} value={p.id}>
                      Under: {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  name="customSubCategory"
                  autoComplete="off"
                  value={newSubName}
                  onChange={(event) => {
                    setNewSubName(event.target.value);
                    if (newSubParentId.length === 0 && parentCategories[0]) {
                      setNewSubParentId(parentCategories[0].id);
                    }
                  }}
                  placeholder="Add custom sub-category…"
                  className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={addCustomSubCategory}
                  className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                >
                  Add
                </button>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Goals for {currentMonthLabel}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Set optional monthly guardrails. Leave blank if you prefer to set them later.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <AmountInput
                  id="ob-spending-limit"
                  name="baseSpendingLimit"
                  label="Max Spending Limit (Optional)"
                  value={spendingLimitText}
                  allowEmpty
                  allowZero
                  placeholder="e.g. 5000…"
                  helperText="Tracks On-Budget expenses & powers alerts."
                  onChange={setSpendingLimitText}
                />
                <AmountInput
                  id="ob-savings-target"
                  name="savingsTarget"
                  label="Monthly Savings Target (Optional)"
                  value={savingsTargetText}
                  allowEmpty
                  allowZero
                  placeholder="e.g. 3000…"
                  helperText="Tracks net transfers into Savings/Investments."
                  onChange={setSavingsTargetText}
                />
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-5">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Tuition &amp; Existing Receivables (Optional)
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Add any active students or money people already owe you before today. Existing
                  receivables use <strong>Old/Existing Due</strong> so your wallet balances stay
                  untouched.
                </p>
              </div>

              {/* Tuition Students */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Starter Tuition Students
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const defaultWalletId =
                        wallets.find((w) => w.isDefault)?.id ?? wallets[0]?.id ?? '';
                      setTuitions((prev) => [
                        ...prev,
                        {
                          localKey: crypto.randomUUID(),
                          name: '',
                          feeText: '',
                          expectedSalaryDay: '5',
                          defaultWalletId,
                        },
                      ]);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    <span>Add Student</span>
                  </button>
                </div>

                {tuitions.map((student, idx) => (
                  <div
                    key={student.localKey}
                    className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 sm:grid-cols-2"
                  >
                    <input
                      type="text"
                      name={`studentName-${String(idx)}`}
                      autoComplete="off"
                      aria-label={`Student ${String(idx + 1)} name`}
                      value={student.name}
                      onChange={(event) => {
                        const val = event.target.value;
                        setTuitions((prev) =>
                          prev.map((row) =>
                            row.localKey === student.localKey ? { ...row, name: val } : row,
                          ),
                        );
                      }}
                      placeholder="Student name…"
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      name={`studentFee-${String(idx)}`}
                      autoComplete="off"
                      inputMode="decimal"
                      aria-label={`Student ${String(idx + 1)} monthly fee`}
                      value={student.feeText}
                      onChange={(event) => {
                        const val = event.target.value;
                        setTuitions((prev) =>
                          prev.map((row) =>
                            row.localKey === student.localKey ? { ...row, feeText: val } : row,
                          ),
                        );
                      }}
                      placeholder="Monthly fee (৳)…"
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                    <input
                      type="number"
                      name={`studentPayDay-${String(idx)}`}
                      inputMode="numeric"
                      autoComplete="off"
                      min={1}
                      max={31}
                      aria-label={`Student ${String(idx + 1)} expected salary day`}
                      value={student.expectedSalaryDay}
                      onChange={(event) => {
                        const val = event.target.value;
                        setTuitions((prev) =>
                          prev.map((row) =>
                            row.localKey === student.localKey
                              ? { ...row, expectedSalaryDay: val }
                              : row,
                          ),
                        );
                      }}
                      placeholder="Pay day (1–31)…"
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`Student ${String(idx + 1)} default receiving wallet`}
                        value={student.defaultWalletId}
                        onChange={(event) => {
                          const val = event.target.value;
                          setTuitions((prev) =>
                            prev.map((row) =>
                              row.localKey === student.localKey
                                ? { ...row, defaultWalletId: val }
                                : row,
                            ),
                          );
                        }}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 text-xs text-[var(--text-primary)]"
                      >
                        {wallets.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name || 'Unnamed wallet'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          setTuitions((prev) =>
                            prev.filter((r) => r.localKey !== student.localKey),
                          );
                        }}
                        aria-label="Remove student"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Old Receivables */}
              <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Old / Existing Receivables
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setReceivables((prev) => [
                        ...prev,
                        {
                          localKey: crypto.randomUUID(),
                          contactName: '',
                          amountText: '',
                          dueDate: '',
                          note: '',
                        },
                      ]);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    <span>Add Receivable</span>
                  </button>
                </div>

                {receivables.map((rec, idx) => (
                  <div
                    key={rec.localKey}
                    className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 sm:grid-cols-2"
                  >
                    <input
                      type="text"
                      name={`receivableName-${String(idx)}`}
                      autoComplete="off"
                      aria-label={`Contact ${String(idx + 1)} name`}
                      value={rec.contactName}
                      onChange={(event) => {
                        const val = event.target.value;
                        setReceivables((prev) =>
                          prev.map((row) =>
                            row.localKey === rec.localKey ? { ...row, contactName: val } : row,
                          ),
                        );
                      }}
                      placeholder="Person name…"
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      name={`receivableAmount-${String(idx)}`}
                      autoComplete="off"
                      inputMode="decimal"
                      aria-label={`Contact ${String(idx + 1)} amount owed`}
                      value={rec.amountText}
                      onChange={(event) => {
                        const val = event.target.value;
                        setReceivables((prev) =>
                          prev.map((row) =>
                            row.localKey === rec.localKey ? { ...row, amountText: val } : row,
                          ),
                        );
                      }}
                      placeholder="Amount owed (৳)…"
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                    <input
                      type="date"
                      name={`receivableDueDate-${String(idx)}`}
                      aria-label={`Contact ${String(idx + 1)} due date`}
                      value={rec.dueDate}
                      onChange={(event) => {
                        const val = event.target.value;
                        setReceivables((prev) =>
                          prev.map((row) =>
                            row.localKey === rec.localKey ? { ...row, dueDate: val } : row,
                          ),
                        );
                      }}
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        name={`receivableNote-${String(idx)}`}
                        autoComplete="off"
                        aria-label={`Contact ${String(idx + 1)} note`}
                        value={rec.note}
                        onChange={(event) => {
                          const val = event.target.value;
                          setReceivables((prev) =>
                            prev.map((row) =>
                              row.localKey === rec.localKey ? { ...row, note: val } : row,
                            ),
                          );
                        }}
                        placeholder="Note (optional)…"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setReceivables((prev) => prev.filter((r) => r.localKey !== rec.localKey));
                        }}
                        aria-label="Remove receivable"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {error !== null ? (
            <p
              role="alert"
              className="mt-4 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
            >
              {error}
            </p>
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          {step > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep((prev) => (prev > 0 ? ((prev - 1) as 0 | 1 | 2 | 3) : 0));
              }}
              className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              Back
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            {step === 3 ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    handleFinish(true);
                  }}
                  className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                >
                  Skip &amp; Finish
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    handleFinish(false);
                  }}
                  className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {busy ? 'Setting up…' : 'Complete Setup'}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleNext}
                className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Next Step
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
