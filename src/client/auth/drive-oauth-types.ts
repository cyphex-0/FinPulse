/**
 * Pure, DOM-free Google Identity Services OAuth2 code-client types so shared
 * client services remain importable under DOM-free Node unit tests (`tsconfig.node.json`).
 */
export interface GoogleCodeResponse {
  code?: string;
  scope?: string;
  state?: string;
  error?: string;
  error_description?: string;
}

export interface GoogleCodeClientError {
  type: 'popup_failed_to_open' | 'popup_closed' | 'unknown';
  message?: string;
}

export interface GoogleCodeClientConfig {
  client_id: string;
  scope: string;
  ux_mode: 'popup' | 'redirect';
  redirect_uri?: string;
  state?: string;
  hint?: string;
  include_granted_scopes?: boolean;
  select_account?: boolean;
  prompt?: string;
  callback?: (response: GoogleCodeResponse) => void;
  error_callback?: (error: GoogleCodeClientError) => void;
}

export interface GoogleCodeClient {
  requestCode: () => void;
}

export interface GoogleAccountsOAuth2 {
  initCodeClient: (config: GoogleCodeClientConfig) => GoogleCodeClient;
}
