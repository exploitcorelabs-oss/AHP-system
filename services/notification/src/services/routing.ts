import { prisma } from '@a-health/database';
import { enabledChannels, env, type RoutedChannel } from '../config/env.js';
import { hasEmailCopy, hasPushCopy } from './templates.js';

export interface Delivery {
  channel: RoutedChannel;
  deliverAfter: Date | null;
}

/** Templates that tell someone about an in-app message they may already have read. */
const GRACE_TEMPLATES = new Set(['thread.message']);

/**
 * Decides which channels one notification goes out on.
 *
 * SMS always: it is the only channel a feature phone has, and the platform's
 * promise is that nobody misses a clinical nudge for want of a smartphone.
 * Push for anyone with an active subscription, and email for anyone with an
 * address on file, on top of that.
 *
 * Push goes at once even for messages: it is free, and it is the nudge that
 * gets the app opened so the paid channels can be skipped. SMS and email wait
 * out the grace period, and the dispatcher drops them if the message has been
 * read by then.
 */
export function planDeliveries(input: {
  templateKey: string;
  hasEmail: boolean;
  activePushSubscriptions: number;
  deliverAfter?: Date | null;
  now?: Date;
  channels?: Set<RoutedChannel>;
}): Delivery[] {
  const now = input.now ?? new Date();
  const channels = input.channels ?? enabledChannels();
  const graceUntil = GRACE_TEMPLATES.has(input.templateKey)
    ? new Date(now.getTime() + env.MESSAGE_SMS_GRACE_SECONDS * 1000)
    : null;
  const later = input.deliverAfter ?? graceUntil;

  const out: Delivery[] = [];
  if (channels.has('push') && input.activePushSubscriptions > 0 && hasPushCopy(input.templateKey)) {
    out.push({ channel: 'push', deliverAfter: input.deliverAfter ?? null });
  }
  if (channels.has('email') && input.hasEmail && hasEmailCopy(input.templateKey)) {
    out.push({ channel: 'email', deliverAfter: later });
  }
  if (channels.has('sms')) {
    out.push({ channel: 'sms', deliverAfter: later });
  }
  return out;
}

/** Looks the recipient up and writes one queued row per channel. Returns their ids. */
export async function routeNotification(input: {
  userId: string;
  templateKey: string;
  payload: Record<string, unknown>;
  deliverAfter?: Date | null;
  now?: Date;
}): Promise<string[]> {
  const [user, activePushSubscriptions] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { email: true } }),
    prisma.pushSubscription.count({ where: { userId: input.userId, revokedAt: null } }),
  ]);
  if (!user) return [];

  const plan = planDeliveries({
    templateKey: input.templateKey,
    hasEmail: Boolean(user.email),
    activePushSubscriptions,
    deliverAfter: input.deliverAfter,
    now: input.now,
  });

  const ids: string[] = [];
  for (const d of plan) {
    const row = await prisma.notificationLog.create({
      data: {
        userId: input.userId,
        channel: d.channel,
        templateKey: input.templateKey,
        payload: input.payload as never,
        deliverAfter: d.deliverAfter,
      },
    });
    ids.push(row.id);
  }
  return ids;
}
