import nodemailer, { type Transporter } from 'nodemailer';
import { createLogger } from '@a-health/logger';
import { env } from '../config/env.js';
import type { SendResult } from './index.js';

const logger = createLogger('notification.email');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<SendResult>;
}

/** Development. Logs that an email would go, never its content or full address. */
export const consoleEmailProvider: EmailProvider = {
  name: 'console',
  async send(message) {
    const [local, domain] = message.to.split('@');
    logger.info('email (console)', {
      to: `${(local ?? '').slice(0, 2)}***@${domain ?? ''}`,
      subject: message.subject,
      length: message.text.length,
    });
    return { ok: true, providerRef: 'console-' + Date.now() };
  },
};

let transporter: Transporter | null = null;

function smtp(): Transporter {
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    // A hung relay must not stall the whole dispatch batch.
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return transporter;
}

/** SMTP, which every mainstream transactional mail provider accepts. */
export const smtpEmailProvider: EmailProvider = {
  name: 'smtp',
  async send(message) {
    try {
      const info = await smtp().sendMail({
        from: env.EMAIL_FROM,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return { ok: true, providerRef: String(info.messageId ?? '').slice(0, 120) };
    } catch (err) {
      const e = err as { responseCode?: number; code?: string };
      // 5xx SMTP replies are permanent (no such mailbox, rejected sender);
      // 4xx and connection errors are worth another try.
      if (typeof e.responseCode === 'number') {
        return {
          ok: false,
          failureCode: `SMTP_${e.responseCode}`,
          retryable: e.responseCode < 500,
        };
      }
      return { ok: false, failureCode: `SMTP_${e.code ?? 'NETWORK'}`.slice(0, 60), retryable: true };
    }
  },
};

export function resolveEmailProvider(): EmailProvider {
  return env.EMAIL_PROVIDER === 'smtp' ? smtpEmailProvider : consoleEmailProvider;
}
