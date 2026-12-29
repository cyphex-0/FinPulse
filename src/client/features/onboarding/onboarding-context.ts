import { createContext, use } from 'react';

export interface OnboardingContextValue {
  openOnboarding: () => void;
}

export const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function useOnboarding(): OnboardingContextValue {
  const ctx = use(OnboardingContext);
  if (ctx === null) {
    throw new Error('useOnboarding must be used within OnboardingGate.');
  }
  return ctx;
}
