import { createContext, use } from 'react';
import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_GROUPING_MODE,
  DEFAULT_HIDE_WHOLE_DECIMALS,
  DEFAULT_TIMEZONE,
} from '../../shared/constants';
import type { FormatBdtOptions } from '../../shared/format';
import type { AppPreferences } from '../../shared/schema';
import { utcToLocalDate, type LocalDate } from '../../shared/calendar';

export interface PreferencesContextValue {
  preferences: AppPreferences | null;
  hasSyncedPreferences: boolean;
  formatOptions: FormatBdtOptions;
  timeZone: string;
  todayLocalDate: LocalDate;
}

export const DEFAULT_FORMAT_OPTIONS: FormatBdtOptions = {
  symbol: DEFAULT_CURRENCY_SYMBOL,
  grouping: DEFAULT_GROUPING_MODE,
  hideWholeDecimals: DEFAULT_HIDE_WHOLE_DECIMALS,
};

export const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function usePreferences(): PreferencesContextValue {
  const ctx = use(PreferencesContext);
  if (ctx !== null) {
    return ctx;
  }
  return {
    preferences: null,
    hasSyncedPreferences: false,
    formatOptions: DEFAULT_FORMAT_OPTIONS,
    timeZone: DEFAULT_TIMEZONE,
    todayLocalDate: utcToLocalDate(Date.now(), DEFAULT_TIMEZONE),
  };
}
