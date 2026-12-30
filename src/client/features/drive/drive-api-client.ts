import type { z } from 'zod';
import {
  DRIVE_MAX_SNAPSHOT_BYTES,
  driveDisconnectResponseSchema,
  driveErrorCodeSchema,
  driveListSnapshotsResponseSchema,
  driveOAuthStartResponseSchema,
  driveStatusResponseSchema,
  driveUploadSnapshotResponseSchema,
  getUtf8ByteLength,
  readBoundedUtf8Stream,
  type DriveDisconnectResponse,
  type DriveErrorCode,
  type DriveListSnapshotsResponse,
  type DriveOAuthStartResponse,
  type DriveStatusResponse,
  type DriveUploadSnapshotRequest,
  type DriveUploadSnapshotResponse,
} from '../../../shared/drive';

import type { BrowserFetchInit } from '../../sync/api-client';

export type DriveFetchLike = (input: string, init: BrowserFetchInit) => Promise<Response>;

export class DriveApiError extends Error {
  readonly status: number;
  readonly code: DriveErrorCode | 'unauthorized' | 'network_error' | 'invalid_response';

  constructor(
    status: number,
    code: DriveErrorCode | 'unauthorized' | 'network_error' | 'invalid_response',
    message: string,
  ) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.code = code;
  }
}

export interface DriveApiClient {
  getStatus: () => Promise<DriveStatusResponse>;
  startRedirectOAuth: () => Promise<DriveOAuthStartResponse>;
  exchangeOAuthCode: (code: string) => Promise<DriveStatusResponse>;
  listSnapshots: () => Promise<DriveListSnapshotsResponse>;
  uploadSnapshot: (payload: DriveUploadSnapshotRequest) => Promise<DriveUploadSnapshotResponse>;
  downloadSnapshotText: (fileId: string) => Promise<string>;
  disconnect: () => Promise<DriveDisconnectResponse>;
}

async function parseDriveErrorResponse(response: Response): Promise<DriveApiError> {
  if (response.status === 401) {
    return new DriveApiError(
      401,
      'unauthorized',
      'Your FinPulse cloud session expired. Sign in again to use Google Drive backups.',
    );
  }
  let code: DriveErrorCode | 'invalid_response' = 'invalid_response';
  let message = 'Google Drive request failed. Try again shortly.';
  try {
    const raw: unknown = await response.json();
    if (typeof raw === 'object' && raw !== null) {
      const obj = raw as Record<string, unknown>;
      const parsedCode = driveErrorCodeSchema.safeParse(obj['code']);
      if (parsedCode.success) {
        code = parsedCode.data;
      }
      if (typeof obj['error'] === 'string' && obj['error'].trim().length > 0) {
        message = obj['error'];
      }
    }
  } catch {
    // Keep generic message.
  }
  return new DriveApiError(response.status, code, message);
}

async function safeFetch(
  fetchFn: DriveFetchLike,
  url: string,
  init: BrowserFetchInit,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new DriveApiError(
      0,
      'network_error',
      'Network error contacting Google Drive backups. Check your connection and try again.',
    );
  }
  if (!response.ok) {
    throw await parseDriveErrorResponse(response);
  }
  return response;
}

async function fetchValidatedJson<T>(
  fetchFn: DriveFetchLike,
  url: string,
  init: BrowserFetchInit,
  schema: z.ZodType<T>,
  invalidMessage: string,
): Promise<T> {
  const res = await safeFetch(fetchFn, url, init);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new DriveApiError(502, 'invalid_response', invalidMessage);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new DriveApiError(502, 'invalid_response', invalidMessage);
  }
  return parsed.data;
}

export function createDriveApiClient(
  fetchFn: DriveFetchLike = (input, init) => globalThis.fetch(input, init),
): DriveApiClient {
  return {
    getStatus() {
      return fetchValidatedJson(
        fetchFn,
        '/api/drive/status',
        { method: 'GET' },
        driveStatusResponseSchema,
        'Invalid Drive status response.',
      );
    },

    startRedirectOAuth() {
      return fetchValidatedJson(
        fetchFn,
        '/api/drive/oauth/start',
        { method: 'POST' },
        driveOAuthStartResponseSchema,
        'Invalid OAuth start response.',
      );
    },

    exchangeOAuthCode(code: string) {
      return fetchValidatedJson(
        fetchFn,
        '/api/drive/oauth/exchange',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        },
        driveStatusResponseSchema,
        'Invalid OAuth exchange response.',
      );
    },

    listSnapshots() {
      return fetchValidatedJson(
        fetchFn,
        '/api/drive/snapshots',
        { method: 'GET' },
        driveListSnapshotsResponseSchema,
        'Invalid snapshot list response.',
      );
    },

    uploadSnapshot(payload: DriveUploadSnapshotRequest) {
      // Exact UTF-8 byte length check (Bengali 3-byte characters can be ~3x `.length`).
      if (getUtf8ByteLength(payload.envelopeJson) > DRIVE_MAX_SNAPSHOT_BYTES) {
        return Promise.reject(
          new DriveApiError(
            413,
            'snapshot_too_large',
            'Snapshot exceeds the 15\u00a0MiB Google Drive upload limit. Export a local JSON backup instead.',
          ),
        );
      }
      return fetchValidatedJson(
        fetchFn,
        '/api/drive/snapshots',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        driveUploadSnapshotResponseSchema,
        'Invalid upload response.',
      );
    },

    async downloadSnapshotText(fileId: string) {
      const res = await safeFetch(fetchFn, `/api/drive/snapshots/${encodeURIComponent(fileId)}`, {
        method: 'GET',
      });
      const bounded = await readBoundedUtf8Stream(res.body, DRIVE_MAX_SNAPSHOT_BYTES);
      if (!bounded.ok) {
        if (bounded.code === 'too_large') {
          throw new DriveApiError(
            413,
            'snapshot_too_large',
            'Downloaded snapshot exceeds the 15\u00a0MiB safety limit.',
          );
        }
        throw new DriveApiError(
          502,
          'invalid_response',
          'Downloaded snapshot was not valid UTF-8.',
        );
      }
      return bounded.text;
    },

    disconnect() {
      return fetchValidatedJson(
        fetchFn,
        '/api/drive',
        { method: 'DELETE' },
        driveDisconnectResponseSchema,
        'Invalid disconnect response.',
      );
    },
  };
}
