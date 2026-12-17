// packages/features/ai/src/chatbot/react/helpers.ts

/**
 * @fileoverview Chat widget helpers
 * @description Pure helpers of the chat widget: the texts a message shows, live-announcement
 * source, link splitting, plain-text transcript and its file name,
 * the typing pace of bot messages (read by the store, which holds a new bot message back for it:
 * one `loading`, owner rule 2026-12-10), and the WhatsApp-like transcript layout (sender groups,
 * ticks). No React, no DOM.
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { BREAKPOINT_THRESHOLDS, CHAT_ANSWER_REASONS, handleError } from '@donotdev/core';
import type { ChatMessage } from '@donotdev/core';

/**
 * Media query of the compact (phone) layout: full-screen panel, `device` `phone`. Below the
 * framework's tablet breakpoint (`BREAKPOINT_THRESHOLDS.tablet`, 768px), the one source of the
 * framework's breakpoints (owner 2026-12-01: it was a private 40rem).
 */
export const COMPACT_QUERY = `(max-width: ${BREAKPOINT_THRESHOLDS.tablet - 1}px)`;

/** Media query of touch screens: Enter adds a line (the send button sends). */
export const TOUCH_QUERY = '(pointer: coarse)';

/** The panel's default title, an i18n key: the bot's name when the host's `widget.title` is absent. */
export const CHAT_DEFAULT_TITLE = 'ai:chatbot.defaults.title';

/**
 * The texts a message shows, in order: its own text (the server's, or the visitor's), then its
 * content's text. A store error and cards are not texts.
 */
export function textsOf(message: ChatMessage): string[] {
  return [message.text, message.content?.text].filter(
    (text): text is string => typeof text === 'string' && text !== ''
  );
}

/**
 * File name of a downloaded transcript: the bot's title as a readable slug (letters, marks and
 * digits of any script kept, lower case, everything else one `-`) and the local day, e.g.
 * `assistante-ia-de-so-hee-2026-12-01.txt`. Never an internal id.
 *
 * @param title - The bot's translated title
 * @param iso - Download time (ISO)
 * @param language - UI language (lower-casing rules)
 * @returns File name
 */
export function transcriptFileName(
  title: string,
  iso: string,
  language: string
): string {
  const slug = title
    .normalize('NFC')
    .toLocaleLowerCase(language)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  const day = chatDayKey(iso);
  return slug === '' ? `${day}.txt` : `${slug}-${day}.txt`;
}

/**
 * True when a message shows something in the transcript: a text, an error, a task, a completed
 * write's « Anything else? », cards, links, buttons, or a live part (a step, a summary, buttons on
 * offer).
 */
export function isShownMessage(message: ChatMessage): boolean {
  return (
    textsOf(message).length > 0 ||
    (message.actions?.length ?? 0) > 0 ||
    message.live !== undefined ||
    message.error !== undefined ||
    message.followUp === true ||
    message.task !== undefined ||
    message.content?.cards !== undefined ||
    message.content?.links !== undefined
  );
}

/**
 * Why an answer is refused, as the visitor reads it: the store's own reason translated, or the
 * server's text.
 *
 * @param invalid - The step's `invalid`
 * @param t - The `ai` namespace's translation
 * @returns The text
 */
export function invalidText(invalid: string, t: (key: string) => string): string {
  return (CHAT_ANSWER_REASONS as readonly string[]).includes(invalid) ? t(`chatbot.invalid.${invalid}`) : invalid;
}

/** Logs a failure of the bot's own code (a store action that threw: a bug, never a server answer). */
export const reportChatbotError = (error: unknown): void => {
  handleError(error, { userMessage: 'Chatbot: an action failed' });
};

/** Local calendar day of an ISO instant (`2026-11-30`): transcript file names, History's rows. */
export function chatDayKey(iso: string): string {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Where a shown message sits in the WhatsApp-like transcript. */
export interface ChatMessageLayout {
  /**
   * First message of a run of one sender (after the other sender): a normal gap above it and the
   * bubble tail on its first bubble. Else a small gap and no tail.
   */
  groupStart: boolean;
}

/**
 * Layout of each message (same order; `null` for a message that shows nothing): sender groups.
 * Consecutive shown messages of one sender are one group (no day pills, owner 2026-12-07).
 *
 * @param messages - Transcript
 * @returns One layout per message
 */
export function getMessageLayouts(
  messages: readonly ChatMessage[]
): (ChatMessageLayout | null)[] {
  let previous: ChatMessage | null = null;
  return messages.map((message) => {
    if (!isShownMessage(message)) return null;
    const groupStart = previous?.actor !== message.actor;
    previous = message;
    return { groupStart };
  });
}

/**
 * Delivery ticks of a visitor message (WhatsApp): `pending` (clock) until the server logged it
 * (its `seq`, from a route or call result), `saved` (one tick), `answered` (two ticks) once saved
 * and a bot message with content follows.
 */
export type ChatTicks = 'pending' | 'saved' | 'answered';

/**
 * Ticks of the visitor message at `index`.
 *
 * @param messages - Transcript
 * @param index - Index of a visitor message
 * @returns Its ticks
 */
export function getTicks(
  messages: readonly ChatMessage[],
  index: number
): ChatTicks {
  if (messages[index]?.seq === undefined) return 'pending';
  return messages
    .slice(index + 1)
    .some((message) => message.actor === 'bot' && isShownMessage(message))
    ? 'answered'
    : 'saved';
}

/** The visitor's latest press of a message's buttons. */
export interface ChatPick {
  /** Index of the pressed button in the message's `actions`. */
  index: number;
  /** The press's visitor message (its bubble carries the pencil that brings the buttons back). */
  messageId: string;
}

/**
 * The latest press of each answered message's buttons, by that message's id: its buttons hide,
 * the press's bubble carries the pencil (D5, W4).
 *
 * @param messages - Transcript
 * @returns Picks by the id of the message whose button was pressed
 */
export function getChoicePicks(messages: readonly ChatMessage[]): ReadonlyMap<string, ChatPick> {
  const picks = new Map<string, ChatPick>();
  for (const message of messages) {
    if (message.actor === 'user' && message.pressed) {
      picks.set(message.pressed.messageId, {
        index: message.pressed.index,
        messageId: message.id,
      });
    }
  }
  return picks;
}

/**
 * Typing pace of the chat (owner decision 2026-12-02, C3; halved to 0.5-1.5 s, owner
 * 2026-12-15): a bot message never appears instantly; the typing dots show first, for a time that
 * grows with its text (Gnewuch et al., ECIS 2018: dynamic delays raise satisfaction over instant
 * answers), `baseMs + perCharMs` per character, kept between `minMs` and `maxMs`. The store holds the message back that long (its
 * `view`: `useChatbot`'s `messages` and `loading`); the server and its other channels (MCP) stay
 * instant.
 */
export const CHAT_PACE = {
  minMs: 500,
  maxMs: 1500,
  baseMs: 300,
  perCharMs: 7.5,
} as const;

/**
 * Typing time of one message: `0` for the visitor's, a message that shows nothing and an error
 * (it follows real work); else {@link CHAT_PACE} on the length of its texts (buttons alone: the
 * minimum).
 *
 * @param message - Transcript message
 * @returns Milliseconds of typing dots before it shows
 */
export function getPaceDelay(message: ChatMessage): number {
  if (message.actor !== 'bot' || !isShownMessage(message)) return 0;
  if (message.error !== undefined) return 0;
  let chars = 0;
  for (const text of textsOf(message)) chars += text.length;
  return Math.min(
    CHAT_PACE.maxMs,
    Math.max(CHAT_PACE.minMs, CHAT_PACE.baseMs + chars * CHAT_PACE.perCharMs)
  );
}

/**
 * Whether a message shows the moment it exists, with no typing dots: the visitor's own (sent, it
 * shows, like WhatsApp), the launcher's hint (already read) and a bot message that shows nothing.
 */
function isInstantMessage(message: ChatMessage): boolean {
  return message.actor === 'user' || message.hint === true || !isShownMessage(message);
}

/**
 * When each message may show (epoch ms, same order): its creation time, or the previous
 * message's show time plus its own typing time when later. The first bot message waits its typing
 * time from its creation; work the bot already did (a lookup, an AI answer) counts as typing
 * time, so a slow answer gets no extra wait. An instant message (the visitor's, one with an
 * action) shows at its creation time, and the messages after it are timed from it. A restored
 * conversation's times are past: it shows at once.
 *
 * @param messages - Transcript
 * @param delayOf - Typing time of a message ({@link getPaceDelay})
 * @returns Show time of each message
 */
export function getRevealTimes(
  messages: readonly ChatMessage[],
  delayOf: (message: ChatMessage) => number
): number[] {
  const times: number[] = [];
  let previous: number | null = null;
  for (const message of messages) {
    const at = Date.parse(message.at);
    const time: number = isInstantMessage(message)
      ? at
      : previous === null
        ? at + delayOf(message)
        : Math.max(at, previous + delayOf(message));
    times.push(time);
    previous = time;
  }
  return times;
}

/**
 * How many messages show at `now`: up to the last one whose show time has come, so an instant
 * message (its time has come) shows with everything before it.
 *
 * @param times - {@link getRevealTimes} of the transcript
 * @param now - Epoch ms
 * @returns Length of the shown prefix
 */
export function getShownCount(times: readonly number[], now: number): number {
  let count = 0;
  for (let i = 0; i < times.length; i += 1) {
    if (times[i]! <= now) count = i + 1;
  }
  return count;
}

/** What the live region announces: the bot texts since the last visitor message. */
export interface ChatAnnouncement {
  /** Id of the last message; changes when something new is announced. */
  id: string;
  texts: string[];
}

/**
 * Source of the live announcement, or `null` while the bot types or when there is nothing new
 * to say. Announces every bot text after the last user message.
 */
export function getAnnouncement(
  messages: readonly ChatMessage[],
  typing: boolean
): ChatAnnouncement | null {
  if (typing) return null;
  const last = messages[messages.length - 1];
  if (!last || last.actor !== 'bot') return null;
  const texts: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.actor !== 'bot') break;
    texts.unshift(...textsOf(message));
  }
  if (texts.length === 0) return null;
  return { id: last.id, texts };
}

/** A piece of bot text: plain, or a link to render as an anchor. */
export type ChatTextPart =
  | { kind: 'text'; value: string }
  | { kind: 'url'; value: string }
  | { kind: 'email'; value: string };

/** http(s) URLs (trailing punctuation left out) and e-mail addresses. */
const LINK_RE =
  /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;

/**
 * Splits text into plain parts and links (http(s) URLs, e-mail addresses), so renderers can make
 * links clickable without rendering HTML. Text without a link is one `text` part.
 */
export function splitLinks(text: string): ChatTextPart[] {
  const parts: ChatTextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_RE)) {
    const index = match.index;
    if (index > last) parts.push({ kind: 'text', value: text.slice(last, index) });
    parts.push(
      match[1] !== undefined
        ? { kind: 'url', value: match[1] }
        : { kind: 'email', value: match[0] }
    );
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', value: text.slice(last) });
  return parts;
}

/** Labels and formatters {@link buildTranscript} needs (already translated). */
export interface ChatTranscriptLabels {
  botName: string;
  youName: string;
  /** "3 results" line for a `cards` output. */
  results: (count: number) => string;
  /** Formats a message's ISO timestamp. */
  time: (iso: string) => string;
}

/**
 * Plain-text transcript of a conversation: one `[time] Speaker: text` line per text (the
 * visitor's presses and typed messages included), a count line per result list.
 */
export function buildTranscript(
  messages: readonly ChatMessage[],
  labels: ChatTranscriptLabels
): string {
  const lines: string[] = [];
  for (const message of messages) {
    const speaker = message.actor === 'user' ? labels.youName : labels.botName;
    const line = (text: string) =>
      lines.push(`[${labels.time(message.at)}] ${speaker}: ${text}`);
    textsOf(message).forEach(line);
    const cards = message.content?.cards;
    if (cards) line(labels.results(cards.items.length));
  }
  return lines.join('\n');
}
