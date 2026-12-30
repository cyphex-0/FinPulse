import { useId, useMemo, useRef, useState } from 'react';
import type { Paisa } from '../../../shared/money';
import type { SavingsGoal } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { BENTO_SUBTLE_STRIP } from '../../components/bento-tokens';
import { DrawerFrame } from '../../components/DrawerFrame';
import { IconColorPicker } from '../../components/IconColorPicker';
import { AlertTriangleIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  computeProjectedSinkingAllocation,
  createSavingsGoal,
  updateSavingsGoal,
} from './savings-service';

export interface SinkingFundAllocationPreviewProps {
  liquidSavingsBalancePaisa: Paisa;
  currentTotalAllocatedPaisa: Paisa;
  originalGoal: Pick<SavingsGoal, 'allocatedAmountPaisa' | 'isArchived'> | null;
  draftAllocatedPaisa: Paisa;
}

/**
 * Live `Unallocated Savings` preview inside Sinking Fund drawers (exported for
 * deterministic SSR Privacy Mask verification).
 */
export function SinkingFundAllocationPreview({
  liquidSavingsBalancePaisa,
  currentTotalAllocatedPaisa,
  originalGoal,
  draftAllocatedPaisa,
}: SinkingFundAllocationPreviewProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const projected = computeProjectedSinkingAllocation(
    liquidSavingsBalancePaisa,
    currentTotalAllocatedPaisa,
    originalGoal,
    draftAllocatedPaisa,
  );

  const isArchivedEdit = originalGoal !== null && originalGoal.isArchived;

  return (
    <div className="space-y-2.5">
      <div className={`${BENTO_SUBTLE_STRIP} space-y-1.5 text-xs`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[var(--text-muted)]">Liquid Savings</span>
          <MoneyAmount
            paisa={liquidSavingsBalancePaisa}
            className="font-medium text-[var(--text-primary)]"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[var(--text-muted)]">
            {isArchivedEdit ? 'Active Allocated (unchanged)' : 'Projected Allocated'}
          </span>
          <MoneyAmount
            paisa={projected.projectedTotalAllocatedPaisa}
            className="font-medium text-[var(--text-primary)]"
          />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-1.5">
          <span className="font-semibold text-[var(--text-primary)]">
            Projected Unallocated Savings
          </span>
          <MoneyAmount
            paisa={projected.projectedUnallocatedSavingsPaisa}
            className={`font-semibold ${
              !isMasked && projected.isOverAllocated
                ? 'text-[var(--status-amber-fg)]'
                : 'text-[var(--status-emerald-fg)]'
            }`}
          />
        </div>
      </div>

      {!isMasked && !isArchivedEdit && projected.isOverAllocated ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3 py-2 text-xs text-[var(--status-amber-fg)]"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="leading-relaxed">
            Over-allocated by{' '}
            <MoneyAmount paisa={projected.overAllocatedAmountPaisa} className="font-semibold" />{' '}
            beyond Liquid Savings. You can still save this goal.
          </p>
        </div>
      ) : null}

      {isArchivedEdit ? (
        <p className="text-[11px] text-[var(--text-muted)]">
          This goal is archived, so editing its allocation does not change active Unallocated
          Savings until you restore it.
        </p>
      ) : null}
    </div>
  );
}

interface SinkingFundFormBodyProps {
  formId: string;
  initialName: string;
  initialTargetText: string;
  initialAllocatedText: string;
  initialTargetDate: string;
  initialIcon: string;
  initialColor: string;
  liquidSavingsBalancePaisa: Paisa;
  currentTotalAllocatedPaisa: Paisa;
  originalGoal: SavingsGoal | null;
  submitError: string | null;
  busy: boolean;
  onSubmit: (values: {
    name: string;
    targetAmountPaisa: Paisa;
    allocatedAmountPaisa: Paisa;
    targetDate: string | null;
    icon: string;
    color: string;
  }) => void;
}

function SinkingFundFormBody({
  formId,
  initialName,
  initialTargetText,
  initialAllocatedText,
  initialTargetDate,
  initialIcon,
  initialColor,
  liquidSavingsBalancePaisa,
  currentTotalAllocatedPaisa,
  originalGoal,
  submitError,
  busy,
  onSubmit,
}: SinkingFundFormBodyProps) {
  const nameId = useId();
  const dateId = useId();
  const targetInputId = `${formId}-target`;
  const allocatedInputId = `${formId}-allocated`;

  const [name, setName] = useState(initialName);
  const [targetText, setTargetText] = useState(initialTargetText);
  const [allocatedText, setAllocatedText] = useState(initialAllocatedText);
  const [targetDate, setTargetDate] = useState(initialTargetDate);
  const [icon, setIcon] = useState(initialIcon);
  const [color, setColor] = useState(initialColor);

  const [nameError, setNameError] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [allocatedError, setAllocatedError] = useState<string | null>(null);

  const draftAllocatedParsed = useMemo(
    () =>
      allocatedText.trim().length > 0
        ? parseAmountInputText(allocatedText, { allowEmpty: true, allowZero: true })
        : { paisa: 0, error: null, isExpression: false },
    [allocatedText],
  );

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNameError(null);
    setTargetError(null);
    setAllocatedError(null);

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setNameError('Enter a name for this savings goal.');
      document.getElementById(nameId)?.focus();
      return;
    }

    const targetParsed = parseAmountInputText(targetText, { allowEmpty: false, allowZero: false });
    if (targetParsed.error !== null || targetParsed.paisa === null) {
      setTargetError(targetParsed.error ?? 'Enter a target amount greater than 0.');
      document.getElementById(targetInputId)?.focus();
      return;
    }

    const allocatedParsed =
      allocatedText.trim().length > 0
        ? parseAmountInputText(allocatedText, { allowEmpty: true, allowZero: true })
        : { paisa: 0, error: null, isExpression: false };
    if (allocatedParsed.error !== null || allocatedParsed.paisa === null) {
      setAllocatedError(allocatedParsed.error ?? 'Enter a valid allocated amount.');
      document.getElementById(allocatedInputId)?.focus();
      return;
    }

    onSubmit({
      name: trimmedName,
      targetAmountPaisa: targetParsed.paisa,
      allocatedAmountPaisa: allocatedParsed.paisa,
      targetDate: targetDate.trim().length > 0 ? targetDate.trim() : null,
      icon,
      color,
    });
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor={nameId} className="block text-xs font-medium text-[var(--text-secondary)]">
          Goal Name
        </label>
        <input
          id={nameId}
          name="goalName"
          type="text"
          autoComplete="off"
          maxLength={120}
          disabled={busy}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(null);
          }}
          placeholder="e.g. Emergency Fund, Laptop Fund…"
          aria-invalid={nameError !== null ? true : undefined}
          className={`h-10 w-full rounded-lg border bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 disabled:opacity-50 ${
            nameError !== null
              ? 'border-[var(--status-rose-border)]'
              : 'border-[var(--border-strong)]'
          }`}
        />
        {nameError !== null ? (
          <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
            {nameError}
          </p>
        ) : null}
      </div>

      <AmountInput
        id={targetInputId}
        name="targetAmount"
        label="Target Amount"
        value={targetText}
        allowZero={false}
        disabled={busy}
        externalError={targetError}
        placeholder="e.g. 50000…"
        onChange={(next) => {
          setTargetText(next);
          setTargetError(null);
        }}
      />

      <AmountInput
        id={allocatedInputId}
        name="allocatedAmount"
        label="Allocated from Liquid Savings"
        value={allocatedText}
        allowEmpty
        allowZero
        disabled={busy}
        externalError={allocatedError}
        placeholder="0…"
        helperText="Virtual earmark only — does not move wallet balances."
        onChange={(next) => {
          setAllocatedText(next);
          setAllocatedError(null);
        }}
      />

      <SinkingFundAllocationPreview
        liquidSavingsBalancePaisa={liquidSavingsBalancePaisa}
        currentTotalAllocatedPaisa={currentTotalAllocatedPaisa}
        originalGoal={originalGoal}
        draftAllocatedPaisa={
          draftAllocatedParsed.error === null && draftAllocatedParsed.paisa !== null
            ? draftAllocatedParsed.paisa
            : 0
        }
      />

      <div className="space-y-1.5">
        <label htmlFor={dateId} className="block text-xs font-medium text-[var(--text-secondary)]">
          Target Date (Optional)
        </label>
        <input
          id={dateId}
          name="targetDate"
          type="date"
          autoComplete="off"
          disabled={busy}
          value={targetDate}
          onChange={(event) => {
            setTargetDate(event.target.value);
          }}
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums disabled:opacity-50"
        />
        <p className="text-[11px] text-[var(--text-muted)]">
          Used to calculate your required monthly contribution.
        </p>
      </div>

      <IconColorPicker icon={icon} color={color} onIconChange={setIcon} onColorChange={setColor} />

      {submitError !== null ? (
        <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {submitError}
        </p>
      ) : null}
    </form>
  );
}

export function CreateSinkingFundDrawer({
  open,
  liquidSavingsBalancePaisa,
  currentTotalAllocatedPaisa,
  onClose,
}: {
  open: boolean;
  liquidSavingsBalancePaisa: Paisa;
  currentTotalAllocatedPaisa: Paisa;
  onClose: () => void;
}) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  return (
    <DrawerFrame
      open={open}
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      title="New Sinking Fund"
      description="Earmark part of your Liquid Savings toward a named goal."
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Create Goal'}
          </button>
        </div>
      }
    >
      <SinkingFundFormBody
        formId={formId}
        initialName=""
        initialTargetText=""
        initialAllocatedText=""
        initialTargetDate=""
        initialIcon="piggy-bank"
        initialColor="#047857"
        liquidSavingsBalancePaisa={liquidSavingsBalancePaisa}
        currentTotalAllocatedPaisa={currentTotalAllocatedPaisa}
        originalGoal={null}
        submitError={error}
        busy={busy}
        onSubmit={(values) => {
          if (submittingRef.current) return;
          submittingRef.current = true;
          setBusy(true);
          setError(null);
          void createSavingsGoal(getDefaultSyncOutbox(), getAppDb(), values)
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to create savings goal.');
            })
            .finally(() => {
              submittingRef.current = false;
              setBusy(false);
            });
        }}
      />
    </DrawerFrame>
  );
}

export function EditSinkingFundDrawer({
  goal,
  liquidSavingsBalancePaisa,
  currentTotalAllocatedPaisa,
  onClose,
}: {
  goal: SavingsGoal;
  liquidSavingsBalancePaisa: Paisa;
  currentTotalAllocatedPaisa: Paisa;
  onClose: () => void;
}) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  return (
    <DrawerFrame
      open
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      title={`Edit ${goal.name}`}
      description="Adjust target amount, allocation, or target date."
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      }
    >
      <SinkingFundFormBody
        key={goal.id}
        formId={formId}
        initialName={goal.name}
        initialTargetText={formatPaisaForInput(goal.targetAmountPaisa)}
        initialAllocatedText={
          goal.allocatedAmountPaisa > 0 ? formatPaisaForInput(goal.allocatedAmountPaisa) : '0'
        }
        initialTargetDate={goal.targetDate ?? ''}
        initialIcon={goal.icon}
        initialColor={goal.color}
        liquidSavingsBalancePaisa={liquidSavingsBalancePaisa}
        currentTotalAllocatedPaisa={currentTotalAllocatedPaisa}
        originalGoal={goal}
        submitError={error}
        busy={busy}
        onSubmit={(values) => {
          if (submittingRef.current) return;
          submittingRef.current = true;
          setBusy(true);
          setError(null);
          void updateSavingsGoal(getDefaultSyncOutbox(), getAppDb(), {
            id: goal.id,
            ...values,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to update savings goal.');
            })
            .finally(() => {
              submittingRef.current = false;
              setBusy(false);
            });
        }}
      />
    </DrawerFrame>
  );
}
