// packages/features/ai/src/chatbot/react/helpers.ts

/**
 * @fileoverview Chat widget helpers
 * @description Pure helpers of the chat widget: form validity, answers, which message holds
 * the live menu or form, whether a rating follow-up waits, live-announcement source,
 * facts comparison, link splitting, plain-text transcript and its file name, tenant text translation, the typing pace of bot messages, and the WhatsApp-like transcript layout (sender groups,
 * day pills, ticks, reply buttons or list). No React, no DOM.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { BREAKPOINT_THRESHOLDS, CHAT_REPLY_BUTTONS_MAX } from '@donotdev/core';
import type {
  ChatAnswers,
  ChatAskField,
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
 * Translates a tenant text: the one path every tenant text of the widget goes through
 * (messages, buttons, forms, teaser, header, transcript). Interpolation values are the app's
 * live `params` overlaid by the text's own `params` (the tree wins on a shared name).
 *
 * @param t - Translate function of the tenant namespace
 * @param text - Text
 * @param params - Live values (the widget's `params` prop)
 * @returns Translated text
 */
export function translateChatText(
  t: (key: string, options?: Record<string, unknown>) => string,
  text: ChatText,
  params?: ChatTextParams
): string {
  return t(text.key, { ...params, ...text.params });
}

/** Field values while a form is being filled: single/text → string, multi → array. */
export type ChatFormValues = Readonly<Record<string, string | readonly string[]>>;

/** True when a field value counts as filled (non-blank string, non-empty array). */
function isFilled(value: string | readonly string[] | undefined): boolean {
  if (value === undefined) return false;
  return typeof value === 'string' ? value.trim() !== '' : value.length > 0;
}

/** True when every required field of a form has a value. */
export function isFormComplete(
  fields: readonly ChatAskField[],
  values: ChatFormValues
): boolean {
  return fields.every((field) => !field.required || isFilled(values[field.id]));
}

/** Builds the `engine.submit()` answers: filled fields only, text trimmed. */
export function buildAnswers(
  fields: readonly ChatAskField[],
  values: ChatFormValues
): ChatAnswers {
  const answers: Record<string, string | readonly string[]> = {};
  for (const field of fields) {
    const value = values[field.id];
    if (!isFilled(value)) continue;
    answers[field.id] = typeof value === 'string' ? value.trim() : value!;
  }
  return answers;
}

/**
 * Id of the message whose menu or form is live: the last bot message of the current node (a
 * rating follow-up the engine posted is not one), only while the engine waits for input. Older
 * menus and forms render disabled.
 */
export function getActiveMessageId(state: ChatEngineState): string | null {
  if (state.status !== 'waiting' || state.currentNodeId === null) return null;
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]!;
    if (
      message.actor === 'bot' &&
      message.followUp === undefined &&
      message.nodeId === state.currentNodeId
    ) {
      return message.id;
    }
  }
  return null;
}

/**
 * True when a rating follow-up the engine posted still waits for the visitor: the end rating
 * until scored, the comment question while the comment is asked. A thanks never waits.
 */
export function isFollowUpLive(message: ChatMessage, state: ChatEngineState): boolean {
  const followUp = message.followUp;
  if (!followUp) return false;
  switch (followUp.kind) {
    case 'csat':
      return state.csat === null;
    case 'csatComment':
      return state.csatStage === 'comment';
    case 'thanks':
      return false;
  }
}

/**
 * Id of the newest message that waits for the visitor: the live menu or form message, or a rating
 * follow-up still unanswered, whichever comes last in the transcript. Only its replies are
 * tappable (WhatsApp: the latest question is the active one); the replies of an older waiting
 * message render disabled until the newer question is answered.
 */
export function getLatestLiveMessageId(state: ChatEngineState): string | null {
  const activeId = getActiveMessageId(state);
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]!;
    if (message.id === activeId || isFollowUpLive(message, state)) return message.id;
  }
  return null;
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

/** True when a message shows something in the transcript (an action alone shows nothing). */
export function isShownMessage(message: ChatMessage): boolean {
  return message.outputs.some((output) => output.type !== 'action');
}

/** Local calendar day of an ISO instant (`2026-11-30`): the transcript's day pills. */
export function chatDayKey(iso: string): string {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Where a shown message sits in the WhatsApp-like transcript. */
export interface ChatMessageLayout {
  /** First message of a new day: a day pill goes above it. */
  newDay: boolean;
  /**
   * First message of a run of one sender (after the other sender or a new day): a normal gap
   * above it and the bubble tail on its first bubble. Else a small gap and no tail.
   */
  groupStart: boolean;
}

/**
 * Layout of each message (same order; `null` for a message that shows nothing): day pills and
 * sender groups. Consecutive shown messages of one sender on the same day are one group.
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
    const newDay =
      previous === null || chatDayKey(previous.at) !== chatDayKey(message.at);
    const groupStart = newDay || previous?.actor !== message.actor;
    previous = message;
    return { newDay, groupStart };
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

/** True when a fact listed in `keys` differs between `prev` and `next` (missing = `null`). */
export function changedFacts(
  keys: readonly string[],
  prev: ChatFacts,
  next: ChatFacts
): boolean {
  return keys.some((key) => (prev[key] ?? null) !== (next[key] ?? null));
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
 * visitor's picks and typed messages, form answers with their option labels, a count line per
 * result list. Live menus, actions and pending lines are left out.
 */
export function buildTranscript(
  messages: readonly ChatMessage[],
  answers: Readonly<Record<string, ChatAnswers>>,
  labels: ChatTranscriptLabels
): string {
  const lines: string[] = [];
  /** Fields of each ask node, from the form it showed. */
  const forms = new Map<string, readonly ChatAskField[]>();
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
        case 'form':
          forms.set(output.nodeId, output.fields);
          break;
        case 'choices':
        case 'action':
        case 'pending':
          break;
      }
    }
    const submitted = message.actor === 'user' ? answers[message.nodeId] : undefined;
    const fields = forms.get(message.nodeId);
    if (message.outputs.length === 0 && submitted && fields) {
      for (const field of fields) {
        const value = submitted[field.id];
        if (value === undefined) continue;
        const shown =
          field.kind === 'single' || field.kind === 'multi'
            ? (typeof value === 'string' ? [value] : value)
                .map((v) => {
                  const option = field.options.find((o) => o.value === v);
                  return option ? labels.tt(option.label) : v;
                })
                .join(', ')
            : typeof value === 'string'
              ? value
              : value.join(', ');
        line(`${labels.tt(field.label)}: ${shown}`);
      }
    }
  }
  return lines.join('\n');
}
