import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes'].includes(v.toLowerCase())));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4008),
  DATABASE_URL: z.string(),

  // The subscription routes are called by signed-in users, so this service
  // verifies the same access tokens as every other one.
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().default('a-health'),
  JWT_AUDIENCE: z.string().default('a-health-api'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(900),

  /**
   * Which channels the router may use, comma-separated. SMS is the floor for
   * feature phones; email and push are added for whoever can receive them.
   * Removing one here switches it off without touching producers.
   */
  NOTIFICATION_CHANNELS: z.string().default('sms,email,push'),

  /** `console` prints instead of sending. Anything else needs a gateway URL. */
  SMS_PROVIDER: z.enum(['console', 'http']).default('console'),
  SMS_GATEWAY_URL: z.string().default(''),
  SMS_GATEWAY_KEY: z.string().default(''),
  SMS_SENDER_ID: z.string().default('A-HEALTH'),

  /**
   * `smtp` works with any mail provider that offers SMTP: Amazon SES,
   * SendGrid, Mailgun, Postmark, Brevo, or a self-hosted relay.
   */
  EMAIL_PROVIDER: z.enum(['console', 'smtp']).default('console'),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  /** true for implicit TLS (usually port 465); false upgrades with STARTTLS. */
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  EMAIL_FROM: z.string().default('A-health <no-reply@localhost>'),
  /** Linked from emails, e.g. https://app.example.co.tz. */
  APP_BASE_URL: z.string().default('http://localhost:3000'),

  /**
   * `live` sends web push (needs the VAPID keys) and Expo push for the mobile
   * app. Generate keys once with `npx web-push generate-vapid-keys`; changing
   * them later invalidates every browser subscription.
   */
  PUSH_PROVIDER: z.enum(['console', 'live']).default('console'),
  WEB_PUSH_VAPID_PUBLIC_KEY: z.string().default(''),
  WEB_PUSH_VAPID_PRIVATE_KEY: z.string().default(''),
  /** A mailto: or https: contact the browser push services can reach. */
  WEB_PUSH_SUBJECT: z.string().default('mailto:admin@localhost'),
  /** Only needed if "enhanced push security" is turned on in the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().default(''),

  DISPATCH_INTERVAL_SECONDS: z.coerce.number().default(10),
  DISPATCH_BATCH_SIZE: z.coerce.number().default(50),

  /**
   * How long an in-app message is given to be read before it is also sent by
   * SMS or email. Long enough that someone with the app open is not charged
   * for a duplicate; short enough that someone who never opens it is not left
   * waiting. Push goes at once: it costs nothing and is the in-app nudge.
   */
  MESSAGE_SMS_GRACE_SECONDS: z.coerce.number().default(180),

  MAX_ATTEMPTS: z.coerce.number().default(4),
});

export const env = envSchema.parse(process.env);

if (env.NODE_ENV === 'production' && env.SMS_PROVIDER === 'console') {
  throw new Error('SMS_PROVIDER=console cannot be used in production — nothing would be sent.');
}

if (env.EMAIL_PROVIDER === 'smtp' && !env.SMTP_HOST) {
  throw new Error('EMAIL_PROVIDER=smtp needs SMTP_HOST.');
}

if (env.PUSH_PROVIDER === 'live' && (!env.WEB_PUSH_VAPID_PUBLIC_KEY || !env.WEB_PUSH_VAPID_PRIVATE_KEY)) {
  throw new Error('PUSH_PROVIDER=live needs WEB_PUSH_VAPID_PUBLIC_KEY and WEB_PUSH_VAPID_PRIVATE_KEY.');
}

export type RoutedChannel = 'sms' | 'email' | 'push';

/**
 * The channels that will actually deliver. In production a console provider
 * would only print, so email and push left on console are switched off rather
 * than crashing the service: SMS keeps working, and nobody's notification is
 * marked sent when it went nowhere.
 */
export function enabledChannels(): Set<RoutedChannel> {
  const wanted = new Set(
    env.NOTIFICATION_CHANNELS.split(',').map((c) => c.trim()).filter(Boolean),
  );
  const out = new Set<RoutedChannel>();
  if (wanted.has('sms')) out.add('sms');
  const prod = env.NODE_ENV === 'production';
  if (wanted.has('email') && !(prod && env.EMAIL_PROVIDER === 'console')) out.add('email');
  if (wanted.has('push') && !(prod && env.PUSH_PROVIDER === 'console')) out.add('push');
  return out;
}
