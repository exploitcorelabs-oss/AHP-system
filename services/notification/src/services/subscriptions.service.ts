import { prisma } from '@a-health/database';
import { env } from '../config/env.js';

export interface SubscribeInput {
  platform: 'web' | 'expo';
  endpoint: string;
  p256dh?: string;
  auth?: string;
  userAgent?: string | null;
}

/**
 * Saves a device's push subscription for the signed-in user.
 *
 * Upserted on the endpoint: a browser re-subscribing after a key rotation, or
 * the same browser used by a second account, moves the row instead of making
 * a duplicate. The second case matters on shared ward computers. Otherwise the
 * previous clinician would keep receiving notifications meant for whoever
 * signed in after them.
 */
export async function subscribe(userId: string, input: SubscribeInput) {
  const data = {
    userId,
    platform: input.platform,
    p256dh: input.p256dh ?? null,
    auth: input.auth ?? null,
    userAgent: input.userAgent?.slice(0, 300) ?? null,
    revokedAt: null,
  };
  const row = await prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: { ...data, endpoint: input.endpoint },
    update: data,
  });
  return serialise(row);
}

/** Only the owner can switch a subscription off; anyone else gets the same quiet no-op. */
export async function unsubscribe(userId: string, endpoint: string): Promise<void> {
  await prisma.pushSubscription.updateMany({
    where: { userId, endpoint, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function listMine(userId: string) {
  const rows = await prisma.pushSubscription.findMany({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  return { data: rows.map(serialise) };
}

export function pushConfig() {
  return {
    /** Null until VAPID keys are configured; the client then hides the option. */
    web_push_public_key: env.WEB_PUSH_VAPID_PUBLIC_KEY || null,
  };
}

function serialise(row: {
  id: string; platform: string; userAgent: string | null; createdAt: Date; lastUsedAt: Date | null;
}) {
  // The endpoint and keys are not echoed back: they are a capability to
  // message this device, and the client already has them.
  return {
    id: row.id,
    platform: row.platform,
    user_agent: row.userAgent,
    created_at: row.createdAt.toISOString(),
    last_used_at: row.lastUsedAt?.toISOString() ?? null,
  };
}
