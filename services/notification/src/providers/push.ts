import * as webpush from 'web-push';
import { createLogger } from '@a-health/logger';
import { env } from '../config/env.js';

const logger = createLogger('notification.push');

export interface PushTarget {
  platform: 'web' | 'expo';
  endpoint: string;
  p256dh?: string | null;
  auth?: string | null;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Path in the app to open when the notification is tapped. */
  url: string;
  /** Lets a newer notification replace an older one of the same kind. */
  tag?: string;
}

export interface PushResult {
  ok: boolean;
  failureCode?: string;
  retryable?: boolean;
  /** The push service says this subscription no longer exists. Stop using it. */
  gone?: boolean;
}

export interface PushProvider {
  readonly name: string;
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export const consolePushProvider: PushProvider = {
  name: 'console',
  async send(target, message) {
    logger.info('push (console)', { platform: target.platform, title: message.title, url: message.url });
    return { ok: true };
  },
};

let vapidSet = false;

async function sendWeb(target: PushTarget, message: PushMessage): Promise<PushResult> {
  if (!target.p256dh || !target.auth) {
    return { ok: false, failureCode: 'WEB_PUSH_KEYS_MISSING', retryable: false, gone: true };
  }
  if (!vapidSet) {
    webpush.setVapidDetails(env.WEB_PUSH_SUBJECT, env.WEB_PUSH_VAPID_PUBLIC_KEY, env.WEB_PUSH_VAPID_PRIVATE_KEY);
    vapidSet = true;
  }
  try {
    await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(message),
      // A day is enough. A nudge about a message that arrives two days late is
      // noise; by then the SMS has done the job.
      { TTL: 86_400, urgency: 'high', timeout: 15_000 },
    );
    return { ok: true };
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      return { ok: false, failureCode: `WEB_PUSH_${status}`, retryable: false, gone: true };
    }
    if (typeof status === 'number') {
      return { ok: false, failureCode: `WEB_PUSH_${status}`, retryable: status >= 500 || status === 429 };
    }
    return { ok: false, failureCode: 'WEB_PUSH_NETWORK', retryable: true };
  }
}

/**
 * Expo's push service, for the planned React Native app. Expo relays to FCM
 * on Android and APNs on iOS, so the app needs no separate credentials here.
 */
async function sendExpo(target: PushTarget, message: PushMessage): Promise<PushResult> {
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        to: target.endpoint,
        title: message.title,
        body: message.body,
        data: { url: message.url },
        sound: 'default',
        priority: 'high',
        ttl: 86_400,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return { ok: false, failureCode: `EXPO_HTTP_${response.status}`, retryable: response.status >= 500 || response.status === 429 };
    }
    const payload = (await response.json().catch(() => ({}))) as {
      data?: { status?: string; details?: { error?: string } };
    };
    if (payload.data?.status === 'error') {
      const code = payload.data.details?.error ?? 'UNKNOWN';
      return {
        ok: false,
        failureCode: `EXPO_${code}`.slice(0, 60),
        retryable: code === 'MessageRateExceeded',
        gone: code === 'DeviceNotRegistered',
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, failureCode: 'EXPO_NETWORK', retryable: true };
  }
}

export const livePushProvider: PushProvider = {
  name: 'live',
  send(target, message) {
    return target.platform === 'expo' ? sendExpo(target, message) : sendWeb(target, message);
  },
};

export function resolvePushProvider(): PushProvider {
  return env.PUSH_PROVIDER === 'live' ? livePushProvider : consolePushProvider;
}
