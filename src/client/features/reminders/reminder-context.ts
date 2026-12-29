import { createContext, use } from 'react';
import type { ReminderBackupStatus, ReminderBannerItem } from './reminder-engine';

export interface ReminderEngineContextValue {
  state: {
    banners: readonly ReminderBannerItem[];
  };
  actions: {
    dismissBanner: (id: string) => Promise<void>;
    /** Pluggable hook for Phases 11–12 weekly local/Google Drive backup reminder banner. */
    setBackupReminderSource: (status: ReminderBackupStatus | null) => void;
  };
  meta: {
    isLoaded: boolean;
    backupHookRegistered: boolean;
  };
}

export const ReminderEngineContext = createContext<ReminderEngineContextValue | null>(null);

export function useReminderEngine(): ReminderEngineContextValue {
  const ctx = use(ReminderEngineContext);
  if (ctx === null) {
    throw new Error('useReminderEngine must be used within ReminderEngineProvider.');
  }
  return ctx;
}
