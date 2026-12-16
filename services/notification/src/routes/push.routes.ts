import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { createAuthGuards, createTokenService } from '@a-health/http';
import { env } from '../config/env.js';
import * as subscriptions from '../services/subscriptions.service.js';

const subscribeSchema = z.discriminatedUnion('platform', [
  z.object({
    platform: z.literal('web'),
    endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'Push endpoints are https'),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
    // Sent by the client because the web app's proxy does not forward the
    // browser's own header. Only used to label the device in a list.
    user_agent: z.string().max(300).optional(),
  }),
  z.object({
    platform: z.literal('expo'),
    token: z.string().regex(/^(Exponent|Expo)PushToken\[[^\]]+\]$/, 'Not an Expo push token'),
  }),
]);

const unsubscribeSchema = z.object({ endpoint: z.string().min(1).max(1000) });

const handle =
  (fn: (req: Request) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = await fn(req);
      if (status === 204) res.status(204).end();
      else res.status(status).json(body);
    } catch (err) {
      next(err);
    }
  };

export function buildPushRouter(): Router {
  const tokens = createTokenService({
    secret: env.JWT_SECRET, issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE, ttlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
  });
  const { requireAuth } = createAuthGuards(tokens);

  const router = Router();

  // The public key is public by design; the browser needs it before it can
  // ask the user for permission.
  router.get('/notifications/push/config', handle(async () => subscriptions.pushConfig()));

  router.get('/notifications/push/subscriptions', requireAuth, handle((req) =>
    subscriptions.listMine(req.auth!.sub)));

  router.post('/notifications/push/subscriptions', requireAuth, handle(async (req) => {
    const input = subscribeSchema.parse(req.body);
    return subscriptions.subscribe(req.auth!.sub, input.platform === 'web'
      ? { platform: 'web', endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: input.user_agent ?? req.header('User-Agent') ?? null }
      : { platform: 'expo', endpoint: input.token, userAgent: req.header('User-Agent') ?? null });
  }, 201));

  router.post('/notifications/push/subscriptions/revoke', requireAuth, handle(async (req) => {
    const { endpoint } = unsubscribeSchema.parse(req.body);
    await subscriptions.unsubscribe(req.auth!.sub, endpoint);
  }, 204));

  return router;
}
