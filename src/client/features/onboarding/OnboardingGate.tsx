import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { formatMonthLabel } from '../../month/month-state';
import { useMonth } from '../../month/month-context';
import { useWallets } from '../../hooks/useFinPulseData';
import { useSyncBootstrap } from '../../sync/sync-context';
import { OnboardingContext, type OnboardingContextValue } from './onboarding-context';
import { evaluateOnboardingGate } from './onboarding-service';
import { OnboardingWizard } from './OnboardingWizard';

export function OnboardingGate({ children }: { children: ReactNode }) {
  const { data: wallets, isLoaded: walletsLoaded } = useWallets();
  const bootstrap = useSyncBootstrap();
  const {
    meta: { currentMonthKey },
  } = useMonth();

  const [dismissedInSession, setDismissedInSession] = useState(false);
  const [manuallyOpened, setManuallyOpened] = useState(false);

  const openOnboarding = useCallback(() => {
    setDismissedInSession(false);
    setManuallyOpened(true);
  }, []);

  const gateState = evaluateOnboardingGate({
    bootstrapCompleted: bootstrap.completed,
    isBootstrapping: bootstrap.isBootstrapping,
    walletsLoaded,
    nonDeletedWalletCount: wallets.length,
    dismissedInSession,
  });

  const showWizard = manuallyOpened && wallets.length === 0 ? true : gateState === 'show_wizard';

  const value = useMemo<OnboardingContextValue>(() => ({ openOnboarding }), [openOnboarding]);

  return (
    <OnboardingContext value={value}>
      {children}
      {showWizard ? (
        <OnboardingWizard
          currentMonthKey={currentMonthKey}
          currentMonthLabel={formatMonthLabel(currentMonthKey)}
          onSkip={() => {
            setManuallyOpened(false);
            setDismissedInSession(true);
          }}
          onComplete={() => {
            setManuallyOpened(false);
            setDismissedInSession(true);
          }}
        />
      ) : null}
    </OnboardingContext>
  );
}
