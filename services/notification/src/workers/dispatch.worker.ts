import { prisma } from '@a-health/database';
import { createLogger } from '@a-health/logger';
import { env, enabledChannels } from '../config/env.js';
import { resolveProvider, type NotificationProvider, type SendResult } from '../providers/index.js';
import { resolveEmailProvider, type EmailProvider } from '../providers/email.js';
import { resolvePushProvider, type PushProvider } from '../providers/push.js';
import { render, renderEmail, renderPush, type LanguageCode } from '../services/templates.js';
import { routeNotification } from '../services/routing.js';

const logger = createLogger('notification.dispatch');

export interface DispatchResult {
  sent: number;
  skipped: number;
  failed: number;
}

export interface Providers {
  sms: NotificationProvider;
  email: EmailProvider;
  push: PushProvider;
}

export function resolveProviders(): Providers {
  return { sms: resolveProvider(), email: resolveEmailProvider(), push: resolvePushProvider() };
}

type QueuedRow = Awaited<ReturnType<typeof loadQueued>>[number];

function loadQueued(now: Date) {
  return prisma.notificationLog.findMany({
    where: {
      status: 'queued',
      attempts: { lt: env.MAX_ATTEMPTS },
      OR: [{ deliverAfter: null }, { deliverAfter: { lte: now } }],
    },
    include: {
      user: {
        select: { phoneNumber: true, email: true, preferredLanguage: true, fullName: true, status: true },
      },
    },
    orderBy: { createdAt: 'asc' },
    take: env.DISPATCH_BATCH_SIZE,
  });
}

/**
 * Drains queued notifications.
 *
 * Three rules carry most of the weight:
 *
 * A row written with channel `app` is a request, not a delivery: it is
 * expanded into one row per channel the recipient can receive (see
 * routing.ts) and closed. Producers in other services never pick a transport.
 *
 * A message the recipient already read is not sent again. Without that check
 * every in-app conversation would also bill an SMS per message, and patients
 * would be woken by texts about messages they had answered an hour earlier.
 *
 * Permanent failures are not retried. A malformed number does not become valid
 * on the fourth attempt, and burning the retry budget on it delays the
 * notifications that would have worked.
 */
export async function dispatchOnce(
  now = new Date(),
  providers: Providers = resolveProviders(),
): Promise<DispatchResult> {
  const queued = await loadQueued(now);

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of queued) {
    const payload = (row.payload ?? {}) as Record<string, unknown>;

    if (row.user.status !== 'active') {
      await mark(row.id, 'failed', { failureCode: 'ACCOUNT_INACTIVE' });
      skipped += 1;
      continue;
    }

    if (row.channel === 'app') {
      // Routing a row is not sending it, so it counts as neither.
      await routeNotification({
        userId: row.userId,
        templateKey: row.templateKey,
        payload,
        deliverAfter: row.deliverAfter,
        now,
      });
      await mark(row.id, 'delivered', { failureCode: 'ROUTED' });
      continue;
    }

    // Superseded: the recipient opened the app and read it. Nothing to send.
    if (row.templateKey === 'thread.message' && typeof payload.messageId === 'string') {
      const message = await prisma.message.findUnique({
        where: { id: payload.messageId },
        select: { readAt: true },
      });
      if (message?.readAt) {
        await mark(row.id, 'delivered', { failureCode: 'SUPERSEDED_READ' });
        skipped += 1;
        continue;
      }
    }

    if ((row.channel === 'email' || row.channel === 'push') && !enabledChannels().has(row.channel)) {
      await mark(row.id, 'failed', { failureCode: 'CHANNEL_DISABLED' });
      skipped += 1;
      continue;
    }

    const vars = Object.fromEntries(
      Object.entries(payload).filter(([, v]) => typeof v === 'string'),
    ) as Record<string, string>;
    const language = row.user.preferredLanguage as LanguageCode;

    let result: SendResult | 'unknown_template' | 'no_address';
    switch (row.channel) {
      case 'sms':
        result = await sendSms(row, language, vars, providers.sms);
        break;
      case 'email':
        result = await sendEmail(row, language, vars, providers.email);
        break;
      case 'push':
        result = await sendPush(row, language, vars, providers.push, now);
        break;
      default:
        await mark(row.id, 'failed', { failureCode: 'UNSUPPORTED_CHANNEL' });
        failed += 1;
        continue;
    }

    if (result === 'unknown_template') {
      // An unknown template is a bug, not a transient failure. Fail it loudly
      // rather than retrying something that will never render.
      logger.error('unknown template', { templateKey: row.templateKey, id: row.id, channel: row.channel });
      await mark(row.id, 'failed', { failureCode: 'UNKNOWN_TEMPLATE' });
      failed += 1;
      continue;
    }

    if (result === 'no_address') {
      // The address went away between routing and sending: an email removed,
      // every browser unsubscribed. Nothing to retry.
      await mark(row.id, 'failed', {
        failureCode: row.channel === 'push' ? 'NO_PUSH_SUBSCRIPTION' : 'NO_EMAIL_ADDRESS',
      });
      skipped += 1;
      continue;
    }

    if (result.ok) {
      await mark(row.id, 'sent', { providerRef: result.providerRef, sentAt: new Date() });
      sent += 1;
      continue;
    }

    const attempts = row.attempts + 1;
    const permanent = result.retryable === false;
    const exhausted = attempts >= env.MAX_ATTEMPTS;

    await prisma.notificationLog.update({
      where: { id: row.id },
      data: {
        attempts,
        failureCode: result.failureCode ?? 'UNKNOWN',
        status: permanent || exhausted ? 'failed' : 'queued',
        // Exponential backoff. Retrying a struggling gateway immediately makes
        // it struggle harder.
        deliverAfter: permanent || exhausted
          ? null
          : new Date(now.getTime() + Math.min(2 ** attempts, 32) * 30_000),
      },
    });
    failed += 1;
  }

  return { sent, skipped, failed };
}

async function sendSms(
  row: QueuedRow,
  language: LanguageCode,
  vars: Record<string, string>,
  provider: NotificationProvider,
): Promise<SendResult | 'unknown_template'> {
  const body = render(row.templateKey, language, vars);
  if (!body) return 'unknown_template';
  return provider.send(row.user.phoneNumber, body);
}

async function sendEmail(
  row: QueuedRow,
  language: LanguageCode,
  vars: Record<string, string>,
  provider: EmailProvider,
): Promise<SendResult | 'unknown_template' | 'no_address'> {
  if (!row.user.email) return 'no_address';
  const email = renderEmail(row.templateKey, language, vars, env.APP_BASE_URL);
  if (!email) return 'unknown_template';
  return provider.send({ to: row.user.email, ...email });
}

/**
 * One push row reaches every device the person has subscribed. It counts as
 * sent if any of them accepted it; subscriptions the push service reports gone
 * are revoked so they are never tried again.
 */
async function sendPush(
  row: QueuedRow,
  language: LanguageCode,
  vars: Record<string, string>,
  provider: PushProvider,
  now: Date,
): Promise<SendResult | 'unknown_template' | 'no_address'> {
  const copy = renderPush(row.templateKey, language, vars);
  if (!copy) return 'unknown_template';

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId: row.userId, revokedAt: null },
  });
  if (subscriptions.length === 0) return 'no_address';

  const message = { ...copy, url: '/', tag: row.templateKey };
  let delivered = 0;
  let retryable = false;
  let lastFailure: string | undefined;

  for (const sub of subscriptions) {
    const r = await provider.send(
      { platform: sub.platform, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
      message,
    );
    if (r.ok) {
      delivered += 1;
      await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastUsedAt: now } });
      continue;
    }
    lastFailure = r.failureCode;
    if (r.gone) {
      await prisma.pushSubscription.update({ where: { id: sub.id }, data: { revokedAt: now } });
    } else if (r.retryable !== false) {
      retryable = true;
    }
  }

  if (delivered > 0) return { ok: true, providerRef: `push:${delivered}/${subscriptions.length}` };
  return { ok: false, failureCode: lastFailure ?? 'PUSH_FAILED', retryable };
}

async function mark(
  id: string,
  status: 'sent' | 'delivered' | 'failed',
  extra: { providerRef?: string; failureCode?: string; sentAt?: Date } = {},
) {
  await prisma.notificationLog.update({
    where: { id },
    data: {
      status: status as never,
      providerRef: extra.providerRef ?? null,
      failureCode: extra.failureCode ?? null,
      sentAt: extra.sentAt ?? null,
      attempts: { increment: 1 },
    },
  });
}

export function startDispatchWorker(): NodeJS.Timeout {
  const timer = setInterval(() => {
    void dispatchOnce()
      .then((r) => {
        if (r.sent + r.failed > 0) logger.info('dispatch', { ...r });
      })
      .catch((e) => logger.error('dispatch failed', { err: String(e) }));
  }, env.DISPATCH_INTERVAL_SECONDS * 1000);
  timer.unref();
  logger.info('dispatch worker started', {
    sms: env.SMS_PROVIDER,
    email: env.EMAIL_PROVIDER,
    push: env.PUSH_PROVIDER,
    channels: [...enabledChannels()].join(','),
    intervalSeconds: env.DISPATCH_INTERVAL_SECONDS,
  });
  return timer;
}
