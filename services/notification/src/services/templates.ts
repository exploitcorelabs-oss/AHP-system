/**
 * Message bodies, per language.
 *
 * Swahili first, and not as a translation of the English — a message read on a
 * feature phone in a rural ward is the primary case here, not the fallback.
 *
 * Kept under 160 characters wherever possible so one message is one SMS. Two
 * segments cost twice as much and arrive out of order often enough to matter.
 */

export type LanguageCode = 'sw' | 'en' | 'fr' | 'ha' | 'am';

type Template = (vars: Record<string, string>) => string;

const TEMPLATES: Record<string, Partial<Record<LanguageCode, Template>>> = {
  'thread.message': {
    sw: (v) => `A-health: ${v.sender ?? 'Daktari'} amekutumia ujumbe. Piga *150*88# au fungua app kusoma.`,
    en: (v) => `A-health: ${v.sender ?? 'Your clinician'} sent you a message. Dial *150*88# or open the app to read it.`,
  },
  'consultation.assigned': {
    sw: () => 'A-health: Daktari amepokea ombi lako. Fungua app au piga *150*88# kuendelea.',
    en: () => 'A-health: A clinician has picked up your request. Open the app or dial *150*88# to continue.',
  },
  'consultation.completed': {
    sw: () => 'A-health: Matibabu yako yamekamilika. Angalia ushauri na dawa kwenye app au *150*88#.',
    en: () => 'A-health: Your consultation is complete. See the advice and prescription in the app or on *150*88#.',
  },
  'adherence.reminder': {
    sw: (v) => `A-health: Ni wakati wa ${v.medication ?? 'dawa'} ${v.dosage ?? ''}. Jibu 1 umemeza, 2 hujameza.`.trim(),
    en: (v) => `A-health: Time for ${v.medication ?? 'your medicine'} ${v.dosage ?? ''}. Reply 1 if taken, 2 if not.`.trim(),
  },
  'checkin.due': {
    sw: () => 'A-health: Ni wakati wa kujibu maswali ya ufuatiliaji. Piga *150*88# au fungua app.',
    en: () => 'A-health: Time for your follow-up check-in. Dial *150*88# or open the app.',
  },
  'screening.invitation': {
    sw: (v) => `A-health: Umealikwa kupima ${v.programme ?? 'afya'}. Jibu 1 kukubali, 2 kukataa.`,
    en: (v) => `A-health: You are invited for ${v.programme ?? 'screening'}. Reply 1 to accept, 2 to decline.`,
  },
};

export function render(
  templateKey: string,
  language: LanguageCode,
  vars: Record<string, string> = {},
): string | null {
  const set = TEMPLATES[templateKey];
  if (!set) return null;
  // Falls back to Swahili, then English. A missing translation must never mean
  // a missing message.
  const template = set[language] ?? set.sw ?? set.en;
  return template ? template(vars) : null;
}

export const knownTemplates = Object.keys(TEMPLATES);

// ---------------------------------------------------------------------------
// Push and email
//
// Separate copy rather than the SMS text reused: a push notification has a
// title and is tapped into the app, so it does not need the USSD code; an
// email has a subject and room for a sentence more. Like SMS, none of it
// carries clinical detail. A lock screen and an inbox are both read by other
// people more often than anyone would like.
// ---------------------------------------------------------------------------

export interface PushCopy { title: string; body: string }
export interface EmailCopy { subject: string; lines: string[] }

const PUSH: Record<string, Partial<Record<LanguageCode, (v: Record<string, string>) => PushCopy>>> = {
  'thread.message': {
    sw: (v) => ({ title: 'Ujumbe mpya', body: `${v.sender ?? 'Daktari'} amekutumia ujumbe.` }),
    en: (v) => ({ title: 'New message', body: `${v.sender ?? 'Your clinician'} sent you a message.` }),
  },
  'consultation.assigned': {
    sw: () => ({ title: 'Daktari amepatikana', body: 'Daktari amepokea ombi lako. Gusa kuendelea.' }),
    en: () => ({ title: 'Clinician assigned', body: 'A clinician has picked up your request. Tap to continue.' }),
  },
  'consultation.completed': {
    sw: () => ({ title: 'Matibabu yamekamilika', body: 'Angalia ushauri na dawa zako.' }),
    en: () => ({ title: 'Consultation complete', body: 'See your advice and prescription.' }),
  },
  'adherence.reminder': {
    sw: (v) => ({ title: 'Muda wa dawa', body: `Ni wakati wa ${v.medication ?? 'dawa'} ${v.dosage ?? ''}`.trim() + '.' }),
    en: (v) => ({ title: 'Medicine reminder', body: `Time for ${v.medication ?? 'your medicine'} ${v.dosage ?? ''}`.trim() + '.' }),
  },
  'checkin.due': {
    sw: () => ({ title: 'Ufuatiliaji', body: 'Ni wakati wa kujibu maswali ya ufuatiliaji.' }),
    en: () => ({ title: 'Follow-up check-in', body: 'Time for your follow-up check-in.' }),
  },
  'screening.invitation': {
    sw: (v) => ({ title: 'Mwaliko wa kupima', body: `Umealikwa kupima ${v.programme ?? 'afya'}.` }),
    en: (v) => ({ title: 'Screening invitation', body: `You are invited for ${v.programme ?? 'screening'}.` }),
  },
};

const EMAIL: Record<string, Partial<Record<LanguageCode, (v: Record<string, string>) => EmailCopy>>> = {
  'thread.message': {
    sw: (v) => ({
      subject: 'Una ujumbe mpya kwenye A-health',
      lines: [`${v.sender ?? 'Daktari'} amekutumia ujumbe.`, 'Ingia kwenye A-health kuusoma na kujibu.'],
    }),
    en: (v) => ({
      subject: 'You have a new message on A-health',
      lines: [`${v.sender ?? 'Your clinician'} sent you a message.`, 'Sign in to A-health to read and reply.'],
    }),
  },
  'consultation.assigned': {
    sw: () => ({
      subject: 'Daktari amepokea ombi lako',
      lines: ['Daktari amepokea ombi lako la matibabu.', 'Ingia kwenye A-health au piga *150*88# kuendelea.'],
    }),
    en: () => ({
      subject: 'A clinician has picked up your request',
      lines: ['A clinician has picked up your consultation request.', 'Sign in to A-health or dial *150*88# to continue.'],
    }),
  },
  'consultation.completed': {
    sw: () => ({
      subject: 'Matibabu yako yamekamilika',
      lines: ['Matibabu yako yamekamilika.', 'Ushauri na dawa ulizoandikiwa zinapatikana kwenye A-health.'],
    }),
    en: () => ({
      subject: 'Your consultation is complete',
      lines: ['Your consultation is complete.', 'Your advice and any prescription are waiting in A-health.'],
    }),
  },
  'adherence.reminder': {
    sw: (v) => ({
      subject: 'Kumbukumbu ya dawa',
      lines: [`Ni wakati wa ${v.medication ?? 'dawa'} ${v.dosage ?? ''}`.trim() + '.', 'Thibitisha kwenye A-health ukishameza.'],
    }),
    en: (v) => ({
      subject: 'Medicine reminder',
      lines: [`Time for ${v.medication ?? 'your medicine'} ${v.dosage ?? ''}`.trim() + '.', 'Confirm in A-health once you have taken it.'],
    }),
  },
  'checkin.due': {
    sw: () => ({
      subject: 'Ni wakati wa ufuatiliaji',
      lines: ['Daktari wako anataka kujua unaendeleaje.', 'Jibu maswali ya ufuatiliaji kwenye A-health au piga *150*88#.'],
    }),
    en: () => ({
      subject: 'Time for your follow-up check-in',
      lines: ['Your clinician would like to know how you are doing.', 'Answer the check-in in A-health or dial *150*88#.'],
    }),
  },
  'screening.invitation': {
    sw: (v) => ({
      subject: 'Mwaliko wa kupima afya',
      lines: [`Umealikwa kupima ${v.programme ?? 'afya'}.`, 'Kubali au kataa mwaliko kwenye A-health.'],
    }),
    en: (v) => ({
      subject: 'You are invited for a health screening',
      lines: [`You are invited for ${v.programme ?? 'screening'}.`, 'Accept or decline the invitation in A-health.'],
    }),
  },
};

function pick<T>(set: Partial<Record<LanguageCode, T>> | undefined, language: LanguageCode): T | undefined {
  if (!set) return undefined;
  return set[language] ?? set.sw ?? set.en;
}

export function hasPushCopy(templateKey: string): boolean {
  return Boolean(PUSH[templateKey]);
}

export function hasEmailCopy(templateKey: string): boolean {
  return Boolean(EMAIL[templateKey]);
}

export function renderPush(
  templateKey: string,
  language: LanguageCode,
  vars: Record<string, string> = {},
): PushCopy | null {
  const t = pick(PUSH[templateKey], language);
  return t ? t(vars) : null;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderEmail(
  templateKey: string,
  language: LanguageCode,
  vars: Record<string, string>,
  appUrl: string,
): { subject: string; text: string; html: string } | null {
  const t = pick(EMAIL[templateKey], language);
  if (!t) return null;
  const copy = t(vars);
  const open = language === 'sw' ? 'Fungua A-health' : 'Open A-health';
  const footer =
    language === 'sw'
      ? 'Huu ni ujumbe wa moja kwa moja kutoka A-health. Usijibu barua pepe hii.'
      : 'This is an automated message from A-health. Please do not reply to this email.';

  const text = [...copy.lines, '', `${open}: ${appUrl}`, '', footer].join('\n');
  // Plain, table-free markup: it renders the same in Gmail, Outlook and a
  // phone's basic mail app, and nothing in it is fetched from elsewhere.
  const html = `<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1d2b36;background:#f6f8f9">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">
<p style="margin:0 0 16px;font-weight:bold;color:#0b5f73">A-health</p>
${copy.lines.map((l) => `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(l)}</p>`).join('\n')}
<p style="margin:20px 0"><a href="${escapeHtml(appUrl)}" style="display:inline-block;background:#0b5f73;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px">${open}</a></p>
<p style="margin:16px 0 0;font-size:12px;color:#6b7b86">${footer}</p>
</div></body></html>`;
  return { subject: copy.subject, text, html };
}
