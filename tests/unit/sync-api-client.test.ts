import { describe, expect, it, vi } from 'vitest';
import {
  SyncAuthError,
  SyncHttpError,
  SyncNetworkError,
  createSyncApiClient,
  type SyncFetchFn,
} from '../../src/client/sync/api-client.ts';

describe('createSyncApiClient', () => {
  it('sends same-origin no-store requests and parses valid responses', async () => {
    const fetchMock = vi.fn<SyncFetchFn>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            serverTime: '2026-12-29T12:00:00.000Z',
            snapshotSeq: 3,
            resetRequired: false,
            hasMore: false,
            nextToken: null,
            changes: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const client = createSyncApiClient('/api/sync', fetchMock);
    const result = await client.pull({ sinceSeq: 1, limit: 25 });
    expect(result.snapshotSeq).toBe(3);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sync/pull?sinceSeq=1&limit=25',
      expect.objectContaining({
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      }),
    );
  });

  it('maps 401 to SyncAuthError, 500 to SyncHttpError, invalid JSON to SyncHttpError, and fetch throw to SyncNetworkError', async () => {
    const authClient = createSyncApiClient(
      '/api/sync',
      vi.fn<SyncFetchFn>(() => Promise.resolve(new Response('{}', { status: 401 }))),
    );
    await expect(authClient.pull({ sinceSeq: 0 })).rejects.toBeInstanceOf(SyncAuthError);

    const errClient = createSyncApiClient(
      '/api/sync',
      vi.fn<SyncFetchFn>(() =>
        Promise.resolve(new Response(JSON.stringify({ error: 'Boom' }), { status: 500 })),
      ),
    );
    await expect(errClient.purge(30)).rejects.toMatchObject({
      name: 'SyncHttpError',
      status: 500,
      message: 'Boom',
    });

    const badJsonClient = createSyncApiClient(
      '/api/sync',
      vi.fn<SyncFetchFn>(() => Promise.resolve(new Response('not-json', { status: 200 }))),
    );
    await expect(badJsonClient.push({ records: [] })).rejects.toBeInstanceOf(SyncHttpError);

    const netClient = createSyncApiClient(
      '/api/sync',
      vi.fn<SyncFetchFn>(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(netClient.pull({ sinceSeq: 0 })).rejects.toBeInstanceOf(SyncNetworkError);
  });
});
