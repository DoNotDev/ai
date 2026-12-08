// packages/features/ai/src/chatbot/react/helpers.ts

/**
 * @fileoverview Chat widget helpers
 * @description Pure helpers of the chat widget: which message holds the live menu, the reply
 * each answered menu shows picked, the welcome layout's
 * condition, the menus' roving tab stop and arrow keys, live-announcement source,
 * facts comparison, link splitting, plain-text transcript and its file name, the typing pace of bot messages, and the WhatsApp-like transcript layout (sender groups,
 * day pills, ticks, reply buttons or list). No React, no DOM.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { BREAKPOINT_THRESHOLDS, CHAT_REPLY_BUTTONS_MAX } from '@donotdev/core';
import type {
  ChatFacts,
  ChatOutput,
  ChatText,
  ChatTextParam,
} from '@donotdev/core';

import type { ChatEngineState, ChatMessage } from '../types';

/**
 * Media query of the compact (phone) layout: full-screen panel, `device` `phone`. Below the
 * framework's tablet breakpoint (`BREAKPOINT_THRESHOLDS.tablet`, 768px), the one source of the
 * framework's breakpoints (owner 2026-12-01: it was a private 40rem).
 */
export const COMPACT_QUERY = `(max-width: ${BREAKPOINT_THRESHOLDS.tablet - 1}px)`;

/** Media query of touch screens: Enter adds a line (the send button sends). */
export const TOUCH_QUERY = '(pointer: coarse)';

/** Live values of tenant texts, by placeholder name (formatted amounts, lists to join). */
export type ChatTextParams = Readonly<Record<string, ChatTextParam>>;

/**
 * Id of the message whose menu is live: the last bot message of the current node, only while the
 * engine waits for input. Menus stay tappable (D5: an answered one folds to its pick, « Change
 * answer » opens it again).
 */
export function getActiveMessageId(state: ChatEngineState): string | null {
  if (state.status !== 'waiting' || state.currentNodeId === null) return null;
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]!;
    if (message.actor === 'bot' && message.nodeId === state.currentNodeId) {
      return message.id;
    }
  }
  return null;
}

/**
 * The reply each answered menu shows picked (W4, owner 2026-12-05): menu message id → the latest
 * picked choice id. A pick (a visitor message with `choiceId`, on the message's node) marks the
 * menu message it was pressed on (`menuMessageId`: a menu node shown twice keeps each pick on its
 * own copy), else (older transcripts, stored turns) the latest message before it of that node
 * whose replies showed that reply; a later pick on the same menu replaces the earlier one
 * (« Change answer »: one answer per menu, never two contradicting ticks). Computed from the
 * transcript alone, so a restored conversation keeps its marks.
 *
 * @param messages - Transcript
 * @returns Latest picked choice id by menu message id
 */
export function getChoicePicks(messages: readonly ChatMessage[]): ReadonlyMap<string, string> {
  const picks = new Map<string, string>();
  messages.forEach((pick, index) => {
    if (pick.actor !== 'user' || pick.choiceId === undefined) return;
    for (let i = index - 1; i >= 0; i -= 1) {
      const message = messages[i]!;
      if (message.actor !== 'bot' || message.nodeId !== pick.nodeId) continue;
      if (pick.menuMessageId !== undefined && message.id !== pick.menuMessageId) continue;
      const showed = message.outputs.some(
        (output) =>
          output.type === 'choices' &&
          output.choices.some((choice) => choice.id === pick.choiceId)
      );
      if (!showed) continue;
      picks.set(message.id, pick.choiceId);
      return;
    }
  });
  return picks;
}

/**
 * Whether the window shows its welcome layout (W7, owner 2026-12-05): the visitor has not acted
 * yet in this conversation (no visitor message: no pick, no typed text), and every bot message so
 * far is text and replies only (cards, an action, a
 * lookup or an error need the transcript). An empty transcript (the first
 * message is still being typed) counts: the welcome shows the typing dots.
 *
 * @param messages - Transcript as the visitor sees it
 * @returns True while the welcome layout replaces the transcript
 */
export function isWelcomeState(messages: readonly ChatMessage[]): boolean {
  return messages.every(
    (message) =>
      message.actor === 'bot' &&
      message.outputs.every(
        (output) => output.type === 'text' || output.type === 'choices'
      )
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
 * True when a message shows something in the transcript: an action alone shows nothing, nor does
 * a menu pick (`choiceId`: it shows as a mark on the menu's reply, no visitor bubble).
 */
export function isShownMessage(message: ChatMessage): boolean {
  if (message.choiceId !== undefined) return false;
  return message.outputs.some((output) => output.type !== 'action');
}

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
 * Delivery ticks of a visitor message (WhatsApp): `pending` (clock) until its turn is saved,
 * `saved` (one tick), `answered` (two ticks) once saved and a bot message with content follows.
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
  if (messages[index]?.saved !== true) return 'pending';
  for (let i = index + 1; i < messages.length; i += 1) {
    const message = messages[i]!;
    if (
      message.actor === 'bot' &&
      message.outputs.some((o) => o.type !== 'action' && o.type !== 'pending')
    ) {
      return 'answered';
    }
  }
  return 'saved';
}

/**
 * How choices show under a bot message (WhatsApp interactive messages): up to
 * `CHAT_REPLY_BUTTONS_MAX` (3) as reply buttons, more as one button opening a list.
 */
export function getChoiceLayout(count: number): 'buttons' | 'list' {
  return count <= CHAT_REPLY_BUTTONS_MAX ? 'buttons' : 'list';
}

/** Text outputs of a message, in order. */
export function textsOf(outputs: readonly ChatOutput[]): ChatText[] {
  const texts: ChatText[] = [];
  for (const output of outputs) {
    if (output.type === 'text' || output.type === 'error') {
      texts.push(output.text);
    }
  }
  return texts;
}

/**
 * Typing pace of the web window (owner decision 2026-12-02, C3): a bot message never appears
 * instantly; the typing dots show first, for a time that grows with its text (Gnewuch et al.,
 * ECIS 2018: dynamic delays raise satisfaction over instant answers), `baseMs + perCharMs` per
 * character, kept between `minMs` and `maxMs`. The engine is untouched: other channels (MCP,
 * headless UIs) stay instant.
 */
export const CHAT_PACE = {
  minMs: 1000,
  maxMs: 3000,
  baseMs: 600,
  perCharMs: 15,
} as const;

/**
 * Typing time of one message: `0` for the visitor's, a message that shows nothing (an action
 * alone), a lookup still pending (its bubble shows its own dots) and an error (it follows real
 * work); else {@link CHAT_PACE} on the length of its translated texts.
 *
 * @param message - Transcript message
 * @param translate - Tenant text to the visitor's language
 * @returns Milliseconds of typing dots before it shows
 */
export function getPaceDelay(
  message: ChatMessage,
  translate: (text: ChatText) => string
): number {
  if (message.actor !== 'bot' || !isShownMessage(message)) return 0;
  if (message.outputs.some((o) => o.type === 'pending' || o.type === 'error')) {
    return 0;
  }
  let chars = 0;
  for (const text of textsOf(message.outputs)) chars += translate(text).length;
  return Math.min(
    CHAT_PACE.maxMs,
    Math.max(CHAT_PACE.minMs, CHAT_PACE.baseMs + chars * CHAT_PACE.perCharMs)
  );
}

/**
 * Whether a message shows the moment it exists, with no typing dots: the visitor's own (sent, it
 * shows, like WhatsApp) and a bot message that does something (an `action` output: the login
 * sheet, the cart, a hand-over open at once, so their message shows with them; owner 2026-12-02).
 * Decided by the message's outputs, never by a prop or the tree.
 */
function isInstantMessage(message: ChatMessage): boolean {
  return (
    message.actor === 'user' ||
    message.outputs.some((output) => output.type === 'action')
  );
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
  texts: ChatText[];
}

/**
 * Source of the live announcement, or `null` while the engine runs (a node is not finished)
 * or when there is nothing new to say. Announces every bot text after the last user message.
 */
export function getAnnouncement(
  messages: readonly ChatMessage[],
  status: ChatEngineState['status']
): ChatAnnouncement | null {
  if (status === 'running' || status === 'idle') return null;
  const last = messages[messages.length - 1];
  if (!last || last.actor !== 'bot') return null;
  const texts: ChatText[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.actor !== 'bot') break;
    texts.unshift(...textsOf(message.outputs));
  }
  if (texts.length === 0) return null;
  return { id: last.id, texts };
}

/** Compares two fact sets by value. */
export function sameFacts(a: ChatFacts, b: ChatFacts): boolean {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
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
  /** Translates a tenant text. */
  tt: (text: ChatText) => string;
  botName: string;
  youName: string;
  /** "3 results" line for a `cards` output. */
  results: (count: number) => string;
  /** Formats a message's ISO timestamp. */
  time: (iso: string) => string;
}

/**
 * Plain-text transcript of a conversation: one `[time] Speaker: text` line per text, the
 * visitor's picks and typed messages, a count line per result list. Live menus, actions and
 * pending lines are left out.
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
    for (const output of message.outputs) {
      switch (output.type) {
        case 'text':
        case 'error':
          line(labels.tt(output.text));
          break;
        case 'userText':
          line(output.value);
          break;
        case 'cards':
          line(labels.results(output.items.length));
          break;
        case 'choices':
        case 'action':
        case 'pending':
          break;
      }
    }
  }
  return lines.join('\n');
}
