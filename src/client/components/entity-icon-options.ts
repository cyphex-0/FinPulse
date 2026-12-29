export interface EntityIconOption {
  id: string;
  label: string;
}

export const ENTITY_ICON_OPTIONS: readonly EntityIconOption[] = [
  { id: 'wallet', label: 'Wallet' },
  { id: 'smartphone', label: 'Mobile' },
  { id: 'piggy-bank', label: 'Savings' },
  { id: 'landmark', label: 'Bank' },
  { id: 'bar-chart-3', label: 'Investment' },
  { id: 'utensils', label: 'Food' },
  { id: 'bus', label: 'Transport' },
  { id: 'home', label: 'Home' },
  { id: 'wifi', label: 'Wi-Fi' },
  { id: 'zap', label: 'Bills' },
  { id: 'lightbulb', label: 'Electricity' },
  { id: 'repeat', label: 'Recurring' },
  { id: 'sparkles', label: 'Personal' },
  { id: 'heart-pulse', label: 'Medical' },
  { id: 'book-open', label: 'Education' },
  { id: 'film', label: 'Entertainment' },
  { id: 'receipt', label: 'Fees' },
  { id: 'trending-up', label: 'Income' },
  { id: 'graduation-cap', label: 'Tuition' },
  { id: 'briefcase', label: 'Salary' },
  { id: 'percent', label: 'Profit' },
  { id: 'plus-circle', label: 'Other' },
  { id: 'shield', label: 'Reserve' },
  { id: 'circle', label: 'General' },
] as const;

export const ENTITY_COLOR_OPTIONS: readonly { hex: string; label: string }[] = [
  { hex: '#10b981', label: 'Emerald' },
  { hex: '#059669', label: 'Deep Emerald' },
  { hex: '#0d9488', label: 'Teal' },
  { hex: '#0ea5e9', label: 'Sky' },
  { hex: '#3b82f6', label: 'Blue' },
  { hex: '#6366f1', label: 'Indigo' },
  { hex: '#8b5cf6', label: 'Violet' },
  { hex: '#ec4899', label: 'Pink' },
  { hex: '#e11d48', label: 'Rose' },
  { hex: '#f97316', label: 'Orange' },
  { hex: '#f59e0b', label: 'Amber' },
  { hex: '#64748b', label: 'Slate' },
] as const;

export const KNOWN_ENTITY_ICON_IDS = new Set(ENTITY_ICON_OPTIONS.map((item) => item.id));
