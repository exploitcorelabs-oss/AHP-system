import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomInt, randomUUID } from 'node:crypto';
import { prisma } from '@a-health/database';
import { createService, createTokenService } from '@a-health/http';
import { env } from '../config/env.js';
import { dispatchOnce, type Providers } from '../workers/dispatch.worker.js';
import { consoleProvider } from '../providers/index.js';
import type { EmailMessage, EmailProvider } from '../providers/email.js';
import type { PushMessage, PushProvider, PushResult, PushTarget } from '../providers/push.js';
import { planDeliveries } from '../services/routing.js';
import { enqueue } from '../services/enqueue.service.js';
import { knownTemplates, renderEmail, renderPush } from '../services/templates.js';
import { buildPushRouter } from '../routes/push.routes.js';

if (!/_dev|_test|localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) {
  throw new Error('Refusing to run tests outside a development database');
}

const users: string[] = [];

after(async () => {
  for (const id of users) {
    await prisma.notificationLog.deleteMany({ where: { userId: id } }).catch(() => undefined);
    await prisma.pushSubscription.deleteMany({ where: { userId: id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id } }).catch(() => undefined);
  }
  await prisma.$disconnect();
});

async function makeUser(opts: { email?: boolean; language?: 'sw' | 'en' } = {}) {
  const user = await prisma.user.create({
    data: {
      phoneNumber: `+2557${randomInt(10_000_000, 99_999_999)}`,
      email: opts.email ? `notify-${randomUUID()}@example.test` : null,
      role: 'clinician',
      status: 'active',
      fullName: 'Channel Test',
      preferredLanguage: opts.language ?? 'en',
    },
  });
  users.push(user.id);
  return user;
}

async function addWebSubscription(userId: string) {
  return prisma.pushSubscription.create({
    data: {
      userId, platform: 'web',
      endpoint: `https://push.example.test/${randomUUID()}`, p256dh: 'p', auth: 'a',
    },
  });
}

/** Records what would have gone out, and answers with whatever the test says. */
function fakes(push: (t: PushTarget) => PushResult = () => ({ ok: true }), emailOk = true) {
  const emails: EmailMessage[] = [];
  const pushes: { target: PushTarget; message: PushMessage }[] = [];
  const email: EmailProvider = {
    name: 'fake',
    async send(m) {
      emails.push(m);
      return emailOk ? { ok: true, providerRef: 'fake' } : { ok: false, failureCode: 'SMTP_550', retryable: false };
    },
  };
  const pushProvider: PushProvider = {
    name: 'fake',
    async send(target, message) {
      pushes.push({ target, message });
      return push(target);
    },
  };
  const providers: Providers = { sms: consoleProvider, email, push: pushProvider };
  return { providers, emails, pushes };
}

const rows = (userId: string) =>
  prisma.notificationLog.findMany({ where: { userId }, orderBy: { channel: 'asc' } });

describe('routing plan', () => {
  const all = new Set(['sms', 'email', 'push'] as const);
  const now = new Date('2026-01-01T00:00:00Z');

  it('sends SMS alone to someone with no email and no subscribed device', () => {
    const plan = planDeliveries({ templateKey: 'consultation.assigned', hasEmail: false, activePushSubscriptions: 0, channels: all, now });
    assert.deepEqual(plan.map((d) => d.channel), ['sms']);
  });

  it('adds push and email for whoever can receive them', () => {
    const plan = planDeliveries({ templateKey: 'consultation.assigned', hasEmail: true, activePushSubscriptions: 2, channels: all, now });
    assert.deepEqual(plan.map((d) => d.channel).sort(), ['email', 'push', 'sms']);
    assert.ok(plan.every((d) => d.deliverAfter === null));
  });

  it('pushes a message at once but holds SMS and email for the grace period', () => {
    const plan = planDeliveries({ templateKey: 'thread.message', hasEmail: true, activePushSubscriptions: 1, channels: all, now });
    const by = Object.fromEntries(plan.map((d) => [d.channel, d.deliverAfter]));
    assert.equal(by.push, null);
    assert.equal(by.sms?.getTime(), now.getTime() + env.MESSAGE_SMS_GRACE_SECONDS * 1000);
    assert.equal(by.email?.getTime(), by.sms?.getTime());
  });

  it('leaves out a channel that is switched off', () => {
    const plan = planDeliveries({
      templateKey: 'consultation.assigned', hasEmail: true, activePushSubscriptions: 1,
      channels: new Set(['sms'] as const), now,
    });
    assert.deepEqual(plan.map((d) => d.channel), ['sms']);
  });
});

describe('push and email copy', () => {
  it('exists in Swahili and English for every template', () => {
    for (const key of knownTemplates) {
      for (const lang of ['sw', 'en'] as const) {
        const push = renderPush(key, lang, { sender: 'Dkt. Asha', medication: 'Amoxicillin', dosage: '500mg', programme: 'saratani' });
        assert.ok(push?.title && push.body, `${key}/${lang} push`);
        assert.ok(push.body.length <= 120, `${key}/${lang} push body is too long for a lock screen`);
        assert.ok(renderEmail(key, lang, {}, 'https://app.example.test'), `${key}/${lang} email`);
      }
    }
  });

  it('escapes variables in the email HTML and links the app', () => {
    const email = renderEmail('thread.message', 'en', { sender: '<script>x</script>' }, 'https://app.example.test')!;
    assert.ok(!email.html.includes('<script>'));
    assert.ok(email.html.includes('&lt;script&gt;'));
    assert.ok(email.html.includes('href="https://app.example.test"'));
    assert.ok(email.text.includes('https://app.example.test'));
  });
});

describe('dispatch over email and push', () => {
  it('emails someone with an address', async () => {
    const user = await makeUser({ email: true });
    await prisma.notificationLog.create({
      data: { userId: user.id, channel: 'email', templateKey: 'consultation.completed', payload: {} },
    });
    const f = fakes();
    await dispatchOnce(new Date(), f.providers);

    const [row] = await rows(user.id);
    assert.equal(row.status, 'sent');
    const mail = f.emails.find((m) => m.to === user.email);
    assert.equal(mail?.subject, 'Your consultation is complete');
  });

  it('does not retry a permanent email failure', async () => {
    const user = await makeUser({ email: true });
    await prisma.notificationLog.create({
      data: { userId: user.id, channel: 'email', templateKey: 'consultation.completed', payload: {} },
    });
    await dispatchOnce(new Date(), fakes(undefined, false).providers);
    const [row] = await rows(user.id);
    assert.equal(row.status, 'failed');
    assert.equal(row.failureCode, 'SMTP_550');
  });

  it('fails an email row for someone without an address instead of retrying it', async () => {
    const user = await makeUser();
    await prisma.notificationLog.create({
      data: { userId: user.id, channel: 'email', templateKey: 'consultation.completed', payload: {} },
    });
    await dispatchOnce(new Date(), fakes().providers);
    const [row] = await rows(user.id);
    assert.equal(row.status, 'failed');
    assert.equal(row.failureCode, 'NO_EMAIL_ADDRESS');
  });

  it('pushes to every device and revokes the ones the push service says are gone', async () => {
    const user = await makeUser();
    const live = await addWebSubscription(user.id);
    const dead = await addWebSubscription(user.id);
    await prisma.notificationLog.create({
      data: { userId: user.id, channel: 'push', templateKey: 'consultation.assigned', payload: {} },
    });

    const f = fakes((t) => (t.endpoint === dead.endpoint
      ? { ok: false, failureCode: 'WEB_PUSH_410', retryable: false, gone: true }
      : { ok: true }));
    await dispatchOnce(new Date(), f.providers);

    const [row] = await rows(user.id);
    assert.equal(row.status, 'sent');
    assert.equal(f.pushes.filter((p) => [live.endpoint, dead.endpoint].includes(p.target.endpoint)).length, 2);
    const after = await prisma.pushSubscription.findUniqueOrThrow({ where: { id: dead.id } });
    assert.ok(after.revokedAt, 'a gone subscription must be revoked');
    const kept = await prisma.pushSubscription.findUniqueOrThrow({ where: { id: live.id } });
    assert.equal(kept.revokedAt, null);
    assert.ok(kept.lastUsedAt);
  });

  it('routes an app row into push, email and SMS', async () => {
    const user = await makeUser({ email: true });
    await addWebSubscription(user.id);
    // What the messaging service writes.
    await prisma.notificationLog.create({
      data: { userId: user.id, channel: 'app', templateKey: 'thread.message', payload: { sender: 'Dkt' } },
    });
    const now = new Date();
    await dispatchOnce(now, fakes().providers);

    const all = await rows(user.id);
    const by = Object.fromEntries(all.map((r) => [r.channel, r]));
    assert.equal(by.app.status, 'delivered');
    assert.equal(by.app.failureCode, 'ROUTED');
    assert.ok(by.push && by.email && by.sms, 'one row per channel');
    assert.ok(by.sms.deliverAfter && by.sms.deliverAfter > now, 'SMS waits out the grace period');
    assert.ok(by.email.deliverAfter && by.email.deliverAfter > now, 'email waits out the grace period');
  });

  it('routes through enqueue the same way', async () => {
    const user = await makeUser();
    const ids = await enqueue({ userId: user.id, templateKey: 'checkin.due' });
    assert.equal(ids.length, 1, 'no email, no device: SMS only');
    const [row] = await rows(user.id);
    assert.equal(row.channel, 'sms');
  });
});

describe('push subscription API', () => {
  const tokens = createTokenService({
    secret: env.JWT_SECRET, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, ttlSeconds: 300,
  });
  const service = createService({ name: 'notification-test', port: 0, routers: [buildPushRouter()] });
  const server = service.start();
  after(() => server.close());
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = (path: string, userId: string | null, init: RequestInit = {}) =>
    fetch(base() + path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(userId ? { Authorization: `Bearer ${tokens.sign({ sub: userId, role: 'clinician', status: 'active', jti: randomUUID() })}` } : {}),
      },
    });

  it('needs a signed-in user', async () => {
    const r = await call('/notifications/push/subscriptions', null, { method: 'POST', body: '{}' });
    assert.equal(r.status, 401);
  });

  it('rejects a malformed subscription', async () => {
    const user = await makeUser();
    const r = await call('/notifications/push/subscriptions', user.id, {
      method: 'POST', body: JSON.stringify({ platform: 'web', endpoint: 'http://insecure.test/x', keys: { p256dh: 'p', auth: 'a' } }),
    });
    assert.equal(r.status, 422);
  });

  it('subscribes, moves a shared browser to whoever signed in last, and revokes', async () => {
    const first = await makeUser();
    const second = await makeUser();
    const endpoint = `https://push.example.test/${randomUUID()}`;
    const body = JSON.stringify({ platform: 'web', endpoint, keys: { p256dh: 'p', auth: 'a' } });

    assert.equal((await call('/notifications/push/subscriptions', first.id, { method: 'POST', body })).status, 201);
    assert.equal((await call('/notifications/push/subscriptions', second.id, { method: 'POST', body })).status, 201);

    const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint } });
    assert.equal(row.userId, second.id, 'the earlier account must stop receiving this browser\'s notifications');

    const mine = await (await call('/notifications/push/subscriptions', second.id)).json() as { data: unknown[] };
    assert.equal(mine.data.length, 1);

    // Someone else cannot switch it off.
    await call('/notifications/push/subscriptions/revoke', first.id, { method: 'POST', body: JSON.stringify({ endpoint }) });
    assert.equal((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint } })).revokedAt, null);

    const r = await call('/notifications/push/subscriptions/revoke', second.id, { method: 'POST', body: JSON.stringify({ endpoint }) });
    assert.equal(r.status, 204);
    assert.ok((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint } })).revokedAt);
  });

  it('accepts an Expo token from the mobile app', async () => {
    const user = await makeUser();
    const r = await call('/notifications/push/subscriptions', user.id, {
      method: 'POST', body: JSON.stringify({ platform: 'expo', token: `ExponentPushToken[${randomUUID()}]` }),
    });
    assert.equal(r.status, 201);
  });
});
