export type AppRouteId = 'home' | 'history' | 'analytics' | 'wallets' | 'settings';

export interface AppRouteDefinition {
  id: AppRouteId;
  path: string;
  label: string;
  mobileLabel: string;
  pageTitle: string;
}

const HOME_ROUTE: AppRouteDefinition = {
  id: 'home',
  path: '/',
  label: 'Home',
  mobileLabel: 'Home',
  pageTitle: 'Home',
};

export const APP_ROUTES: readonly AppRouteDefinition[] = [
  HOME_ROUTE,
  {
    id: 'history',
    path: '/history',
    label: 'History',
    mobileLabel: 'History',
    pageTitle: 'History',
  },
  {
    id: 'analytics',
    path: '/analytics',
    label: 'Analytics',
    mobileLabel: 'Analytics',
    pageTitle: 'Analytics',
  },
  {
    id: 'wallets',
    path: '/wallets',
    label: 'Wallets',
    mobileLabel: 'Wallets',
    pageTitle: 'Wallets',
  },
  {
    id: 'settings',
    path: '/settings',
    label: 'More / Settings',
    mobileLabel: 'More',
    pageTitle: 'Settings',
  },
] as const;

export function resolveRouteId(pathname: string): AppRouteId {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  switch (normalized) {
    case '/history':
      return 'history';
    case '/analytics':
      return 'analytics';
    case '/wallets':
      return 'wallets';
    case '/settings':
      return 'settings';
    default:
      return 'home';
  }
}

export function getRouteDefinition(routeId: AppRouteId): AppRouteDefinition {
  return APP_ROUTES.find((r) => r.id === routeId) ?? HOME_ROUTE;
}
