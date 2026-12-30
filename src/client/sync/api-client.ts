import {
  syncPullResponseSchema,
  syncPurgeItemsResponseSchema,
  syncPurgeResponseSchema,
  syncPushResponseSchema,
  type SyncPullResponse,
  type SyncPurgeItemsRequest,
  type SyncPurgeItemsResponse,
  type SyncPurgeResponse,
  type SyncPushRequest,
  type SyncPushResponse,
} from '../../shared/sync';
import {
  SyncAuthError,
  SyncHttpError,
  SyncNetworkError,
  type SyncApiClient,
  type SyncPullParams,
} from './api-types';

export { SyncAuthError, SyncHttpError, SyncNetworkError };
export type { SyncApiClient, SyncPullParams };

export interface BrowserFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  credentials?: 'same-origin' | 'include' | 'omit';
  cache?: 'no-store' | 'no-cache';
}

export type SyncFetchFn = (input: string, init: BrowserFetchInit) => Promise<Response>;

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const raw: unknown = await response.json();
    if (
      typeof raw === 'object' &&
      raw !== null &&
      'error' in raw &&
      typeof raw.error === 'string' &&
      raw.error.length > 0
    ) {
      return raw.error;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }
  return fallback;
}

async function fetchSyncJson(
  fetchFn: SyncFetchFn,
  input: string,
  init: BrowserFetchInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(input, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new SyncNetworkError();
  }

  if (response.status === 401) {
    throw new SyncAuthError();
  }
  if (!response.ok) {
    const message = await readErrorMessage(
      response,
      `Sync request failed (${String(response.status)}).`,
    );
    throw new SyncHttpError(response.status, message);
  }
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new SyncHttpError(response.status, 'Sync server returned invalid JSON.');
  }
}

export function createSyncApiClient(
  basePath = '/api/sync',
  fetchImpl?: SyncFetchFn,
): SyncApiClient {
  const defaultFetch: SyncFetchFn = (url, init) => fetch(url, init);
  const fetchFn = fetchImpl ?? defaultFetch;

  return {
    async push(request: SyncPushRequest): Promise<SyncPushResponse> {
      const raw = await fetchSyncJson(fetchFn, `${basePath}/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      return syncPushResponseSchema.parse(raw);
    },

    async pull(params: SyncPullParams): Promise<SyncPullResponse> {
      const search = new URLSearchParams();
      if (params.token !== undefined) {
        search.set('token', params.token);
      } else if (params.sinceSeq !== undefined) {
        search.set('sinceSeq', String(params.sinceSeq));
      }
      if (params.limit !== undefined) {
        search.set('limit', String(params.limit));
      }
      const query = search.toString();
      const url = query.length > 0 ? `${basePath}/pull?${query}` : `${basePath}/pull`;
      const raw = await fetchSyncJson(fetchFn, url, { method: 'GET' });
      return syncPullResponseSchema.parse(raw);
    },

    async purge(retentionDays?: number): Promise<SyncPurgeResponse> {
      const raw = await fetchSyncJson(fetchFn, `${basePath}/purge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(retentionDays !== undefined ? { retentionDays } : {}),
      });
      return syncPurgeResponseSchema.parse(raw);
    },

    async purgeItems(request: SyncPurgeItemsRequest): Promise<SyncPurgeItemsResponse> {
      const raw = await fetchSyncJson(fetchFn, `${basePath}/purge-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      return syncPurgeItemsResponseSchema.parse(raw);
    },
  };
}
