import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { defineMiddleware } from 'hono/handler';
import {
  syncPullQuerySchema,
  syncPurgeItemsRequestSchema,
  syncPurgeRequestSchema,
  syncPushRequestSchema,
} from '../../shared/sync';
import type { AppEnv } from '../auth/middleware';
import { isAllowedOrigin } from '../auth/security';
import { handleSyncPull } from './pull';
import { handleSyncPurge, handleSyncPurgeItems } from './purge';
import { handleSyncPush } from './push';

export interface SyncRoutesOptions {
  now?: () => Date;
}

const requireAllowedOrigin = defineMiddleware<AppEnv>(async (c, next) => {
  if (!isAllowedOrigin(c.req.raw)) {
    return c.json({ error: 'Forbidden origin' }, 403);
  }
  await next();
});

function rejectBadRequest(message: string) {
  return (
    result: { success: boolean },
    c: { json: (body: { error: string }, status: 400) => Response },
  ) => {
    if (!result.success) {
      return c.json({ error: message }, 400);
    }
    return undefined;
  };
}

export function createSyncRoutes(options?: SyncRoutesOptions) {
  return new Hono<AppEnv>()
    .post(
      '/push',
      requireAllowedOrigin,
      zValidator('json', syncPushRequestSchema, rejectBadRequest('Invalid sync push payload')),
      async (c) => {
        const payload = c.req.valid('json');
        const now = options?.now?.() ?? new Date();
        const response = await handleSyncPush(c.env.DB, payload, now);
        return c.json(response, 200);
      },
    )
    .get(
      '/pull',
      zValidator('query', syncPullQuerySchema, rejectBadRequest('Invalid sync pull query')),
      async (c) => {
        const query = c.req.valid('query');
        const now = options?.now?.() ?? new Date();
        const result = await handleSyncPull(
          c.env.DB,
          {
            ...(query.sinceSeq !== undefined ? { sinceSeq: query.sinceSeq } : {}),
            ...(query.token !== undefined ? { token: query.token } : {}),
            ...(query.limit !== undefined ? { limit: query.limit } : {}),
          },
          now,
        );
        if (!result.ok) {
          return c.json({ error: result.error }, result.status);
        }
        return c.json(result.data, 200);
      },
    )
    .post(
      '/purge',
      requireAllowedOrigin,
      zValidator('json', syncPurgeRequestSchema, rejectBadRequest('Invalid sync purge payload')),
      async (c) => {
        const payload = c.req.valid('json');
        const now = options?.now?.() ?? new Date();
        const response = await handleSyncPurge(c.env.DB, payload.retentionDays, now);
        return c.json(response, 200);
      },
    )
    .post(
      '/purge-items',
      requireAllowedOrigin,
      zValidator(
        'json',
        syncPurgeItemsRequestSchema,
        rejectBadRequest('Invalid sync purge-items payload'),
      ),
      async (c) => {
        const payload = c.req.valid('json');
        const now = options?.now?.() ?? new Date();
        const response = await handleSyncPurgeItems(c.env.DB, payload.items, now);
        return c.json(response, 200);
      },
    );
}
