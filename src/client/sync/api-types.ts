import type {
  SyncPullResponse,
  SyncPurgeItemsRequest,
  SyncPurgeItemsResponse,
  SyncPurgeResponse,
  SyncPushRequest,
  SyncPushResponse,
} from '../../shared/sync';

export class SyncAuthError extends Error {
  readonly status = 401;
  constructor(message = 'Session expired. Sign in again to resume cloud sync.') {
    super(message);
    this.name = 'SyncAuthError';
  }
}

export class SyncHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'SyncHttpError';
    this.status = status;
  }
}

export class SyncNetworkError extends Error {
  constructor(message = 'Network unavailable. Changes stay saved locally.') {
    super(message);
    this.name = 'SyncNetworkError';
  }
}

export interface SyncPullParams {
  sinceSeq?: number;
  token?: string;
  limit?: number;
}

export interface SyncApiClient {
  push: (request: SyncPushRequest) => Promise<SyncPushResponse>;
  pull: (params: SyncPullParams) => Promise<SyncPullResponse>;
  purge: (retentionDays?: number) => Promise<SyncPurgeResponse>;
  purgeItems: (request: SyncPurgeItemsRequest) => Promise<SyncPurgeItemsResponse>;
}
