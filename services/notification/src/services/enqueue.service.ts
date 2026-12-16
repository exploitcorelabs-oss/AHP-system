import { knownTemplates } from './templates.js';
import { routeNotification } from './routing.js';

/**
 * The only way anything gets queued from inside this service.
 *
 * Producers name a template and supply variables; they never write a message
 * body. That keeps every outbound string in one reviewed file, translatable,
 * and countable — and it is what makes it possible to answer "what exactly do
 * we send patients?" without grepping nine services.
 *
 * Producers never pick a channel either. One call becomes an SMS, and an email
 * and a push notification where the recipient can receive them.
 *
 * Other services cannot import this, so they write a NotificationLog row with
 * channel `app` instead, and the dispatcher routes it the same way.
 */
export async function enqueue(input: {
  userId: string;
  templateKey: string;
  vars?: Record<string, string>;
  /** Message templates default to a grace period so a read message is never resent. */
  deliverAfter?: Date;
}): Promise<string[]> {
  if (!knownTemplates.includes(input.templateKey)) {
    throw new Error(`Unknown notification template: ${input.templateKey}`);
  }
  return routeNotification({
    userId: input.userId,
    templateKey: input.templateKey,
    payload: input.vars ?? {},
    deliverAfter: input.deliverAfter ?? null,
  });
}
