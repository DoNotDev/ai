// packages/features/ai/src/chatbot/handoff.ts

/**
 * @fileoverview The framework's e-mail hand-over
 * @description The browser handler of the built-in `contact` capability when it is a browser one
 * (`contact({ channel: 'mailto' })`): the visitor's mail app opens on a message to the host's
 * address, with the conversation's reference in it. Built from what the host gives
 * (`ChatbotHost.handoff`: the address, optionally its own subject and body). The store runs it
 * only on the visitor's press of the contact button; never on typed text.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { BrowserHandler } from './store/types';

/** Characters of the conversation id that make its reference (`{{ref}}`). */
export const CHAT_HANDOFF_REF_LENGTH = 8;

/** Framework texts of the hand-over e-mail (`ai:chatbot.handoff.*`, every framework language). */
export const CHAT_HANDOFF_TEXTS = {
  subject: 'ai:chatbot.handoff.subject',
  body: 'ai:chatbot.handoff.body',
} as const;

/** What a host gives for the hand-over e-mail. */
export interface ChatHostHandoff {
  /** Address the visitor's message goes to. */
  email: string;
  /** Subject, an i18n key; absent: the framework's (`ai:chatbot.handoff.subject`). `{{ref}}` is available. */
  subject?: string;
  /** Body, an i18n key; absent: the framework's (`ai:chatbot.handoff.body`). `{{ref}}` is available. */
  body?: string;
}

/**
 * The hand-over handler: opens the visitor's mail app on `mailto:<email>` with the subject and
 * body, each translated with `{{ref}}` (the first {@link CHAT_HANDOFF_REF_LENGTH} characters of
 * the conversation's context id).
 *
 * @param handoff - The host's address and optional texts
 * @param t - Translates an i18n key with values
 * @param contextId - Reads the conversation's context id when pressed
 * @returns The browser handler of `contact`
 */
export function createChatHandoff(
  handoff: ChatHostHandoff,
  t: (key: string, values: Record<string, unknown>) => string,
  contextId: () => string | null
): BrowserHandler {
  return () => {
    const ref = (contextId() ?? '').slice(0, CHAT_HANDOFF_REF_LENGTH);
    const subject = encodeURIComponent(t(handoff.subject ?? CHAT_HANDOFF_TEXTS.subject, { ref }));
    const body = encodeURIComponent(t(handoff.body ?? CHAT_HANDOFF_TEXTS.body, { ref }));
    window.location.href = `mailto:${handoff.email}?subject=${subject}&body=${body}`;
  };
}
