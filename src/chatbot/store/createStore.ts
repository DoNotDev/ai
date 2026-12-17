// packages/features/ai/src/chatbot/store/createStore.ts

/**
 * @fileoverview Headless chatbot store factory (`createChatbotStore`)
 * @description The chatbot's single source of truth, as a factory: the conversation, the open flow
 * and the server's last `list`, and what the visitor sees of them (`view`). Each store built here
 * is independent: its own state, its own busy count, its own pace timer and view cache. The
 * page's bot (`useChatbotStore`, `store.ts`) is one of them, built with `persist` and `register`;
 * the admin console's test pane builds another, in memory, read through `ChatbotRuntimeProvider`
 * (decision `2026-12-13-ai-admin-console` D19). A store owns no rule the server
 * owns (Rules › API › adapters): what the caller may use, the welcome, whether typing is open,
 * every text and every check come from the server; the store only sequences them.
 *
 * What the visitor sees (owner rule 2026-12-10: one shape, one loading, built in one place,
 * {@link viewOf}): every bot turn is one complete `ChatMessage`, its buttons titled when the
 * message is built (their own title, else their capability's from the list), never afterwards;
 * the open step, the summary before a write and the buttons on offer are that turn's `live` part.
 * A new bot message is held back for its typing time (the human pace, owner decision 2026-12-02:
 * `getPaceDelay`); while a request runs or a message is held, `loading` is true and nothing new of
 * the turn shows (a live part already on screen stays, locked). Then the turn shows whole.
 *
 * Rules it enforces (design V2 sections 1, 2, 4, 5; build plan section 2):
 * - Never acts on its own. Typed text never runs a browser capability: routed to one, the store
 *   only shows its button; the visitor's press runs the host handler. A routed writing capability
 *   starts steps; nothing is sent before [Envoyer].
 * - No routing inside a flow: typed text there is the open step's answer.
 * - The card's fills first (a filled field is never asked), then one step per required field
 *   still missing, in schema order (`stepsFromSchema`), that the earlier answers call for
 *   (`askedStep`); an answer changed by the pencil drops those that no longer fit it. An optional field is never asked up
 *   front: the server asks for it with `input_required` when it needs it; but a file argument is
 *   (with [Passer]), as no elicitation carries a file.
 * - Files (MCP files extension): a `files` step's picked `File`s stay in the store, the call sends
 *   their references (`AIFileRef`); on `upload_required` all go to their targets at once
 *   (`transport.upload`), then the same call is sent again with the server's `requestState`, same
 *   key. The flow keeps the state for its later calls (an `input_required` round, a retry, a
 *   reload): the files go up once; new files drop it. A file no longer here (picked before a
 *   reload) reopens its step. Then a read-only
 *   capability is called; a writing one ends on a summary with [Envoyer], [Annuler] and a pencil
 *   per field.
 * - A capability asked as one form (`CapabilityCard.form`) shows every question its answers call for
 *   at once: no step, no summary. Its answers live in the flow (`fill`), are checked together on
 *   [Envoyer], and a refused one, here or by the server, carries its reason on the form. Once sent,
 *   they are the visitor's message.
 * - One UUIDv4 idempotency key per [Envoyer] input: a press after a failure resends it with the
 *   same key; a pencil or a form's answer (an edited input) or a key-reused refusal drops it. A pencil reopens its
 *   step, or (`edit(field, text)`) takes the line's new answer in place, checked like a typed one.
 * - A completed write closes its send: the flow ends, and its result message is marked
 *   `followUp` (the UI ends it with « Anything else? »), with the result's follow-up buttons
 *   (none: no buttons under it).
 * - `input_required`: each requested schema becomes steps, the answers merge into the arguments,
 *   and the same call is sent again.
 * - Server issues reopen the step at their path. Invalid answers count with router misses; from
 *   the list's `invalidAnswerLimit` on, the bot offers contact: in the router's reply after a
 *   miss (one reply, one message), as its own message after an invalid answer.
 * - A conversation capability (a field filled from `history`) receives every typed message, with
 *   the capped history and the arguments it started with (an entity verb's `table`), until
 *   [Annuler].
 * - A routed capability starts exactly like a button's `Action`: its name and preset
 *   `arguments` (`RouteResult`: an entity verb's `{ table }`).
 * - Busy while a request runs (a call, a route, a rating, the list): every action but
 *   `configure`, `setUser`, `close`, History's list and the view's own (`see`, `reopen`,
 *   `setDictation`, `showTeaser`) is refused meanwhile. A step answered locally is never busy, so
 *   the widget's field never turns disabled under the visitor's typing.
 * - The window's state lives here too, so a panel that remounts loses nothing (owner 2026-12-15):
 *   History (its list read through the `history` capability, a read answered after the visitor
 *   moved on dropped, or a past conversation read-only with its ratings), the last message seen at
 *   the log's bottom, the buttons a pencil brought back, dictation, the teaser, and whether the
 *   window was opened. The account's part of it (History with its read in flight, last seen,
 *   pencil buttons, dictation's state) is reset by every user change, so one account's never
 *   shows to the next. A first list that fails leaves the bot unavailable (`status` `error`,
 *   nothing loading) until a read answers: the next open, or `retry`.
 * - The list is fetched once the visitor is known (`setUser`, in the background: the welcome is
 *   there before the window opens; owner 2026-12-16), after each call, on every user change and on
 *   each reopening; the first opening uses the background one, or reads it when that failed. The
 *   server's adoption rule decides the context. A read-only call runs with no flow: nothing is asked meanwhile, and a
 *   reload drops it (nothing to resend).
 * - Where the conversation lives (owner decision 2026-12-10, S1): a guest's in the browser (the
 *   persisted part, shared by the tabs); a signed-in visitor's on the server only. Signed in, a
 *   store holding no conversation (a page load, a sign-in, an opening not acted on) asks the list
 *   to `resume`: the server picks the conversation to continue (the one presented when they acted
 *   in it, else their latest one they acted in) and returns its stored turns; the store rebuilds
 *   them with the live builders ({@link answersOf}), as stored (their language), button titles
 *   from the current list, shown at once. « New » (`restart`) is a new conversation that is
 *   theirs at once. A sign-out drops the account's conversation: a new guest one starts empty.
 * - A rating is the `rate` capability (arguments `{ seq, value }`, one key per press), shown once
 *   the server recorded it.
 * - Never sends more than the caps the list publishes: typed text cut to `textMax` (a text step's
 *   own `maxLength` while it is open: a report's text takes 4,000), history to the last
 *   `historyItemsMax` items of at most `historyTextMax` characters. No other security here: the
 *   server checks every call.
 *
 * @version 0.3.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { create } from 'zustand';
import type { StateCreator } from 'zustand';

import {
  AI_ERROR,
  aiFileField,
  CHAT_ERROR,
  createDoNotDevStore,
  DoNotDevError,
  FEATURE_STATUS,
  generateUUID,
} from '@donotdev/core';
import type {
  AIFileRef,
  CapabilityCall,
  CapabilityCard,
  CapabilityResult,
  ChatPress,
  ChatError,
  ChatHistoryView,
  ChatMessage,
  ChatPastConversation,
  ChatRating,
  ChatSummaryLine,
  ChatTurn,
  ClientFill,
  HistoryItem,
  ListRequest,
  ListResult,
} from '@donotdev/core';

import { registerChatbotRuntime } from '../runtime';
import type { ChatbotRuntime } from '../runtime';
import { getPaceDelay, getRevealTimes, getShownCount } from '../react/helpers';
import { createChatbotSelect } from './select';
import {
  ERROR_OF,
  answersOf,
  buttonOf,
  cardsIn,
  replyOf,
  seqOf,
  titled,
  transcriptOf,
} from './answers';
import {
  askedStep,
  checkAnswer,
  fittingArguments,
  formAnswers,
  isRecord,
  stepsFromSchema,
  typedTextMax,
} from './steps';
import { CHAT_CONTACT } from './types';
import type {
  ChatFlow,
  ChatbotActions,
  ChatbotState,
  ChatbotStore,
  ChatbotStoreDeps,
  ChatbotView,
  UnansweredRequest,
} from './types';

/**
 * The store's message for a failed request. The callable provider rejects with a
 * `DoNotDevError` whose `details.serverCode` is the server's code; without one, no server
 * answered (`network`). Anything else is a bug and propagates.
 */
function errorOf(error: unknown): ChatError {
  if (!(error instanceof DoNotDevError)) throw error;
  const code: unknown = error.details?.serverCode;
  if (typeof code !== 'string') return CHAT_ERROR.NETWORK;
  return ERROR_OF[code] ?? CHAT_ERROR.SERVER;
}

/**
 * The conversation is the visitor's once they acted in it: a press or a typed message (owner
 * 2026-12-09, 2026-12-10): their bubble (a rebuilt press has its own: the call carries the
 * pressed label). Until then it is the opening alone, the list's welcome or the launcher's hint it
 * was opened from: the welcome is re-read with every list (the visitor's language and audience
 * now), the hint's buttons re-titled; never stored. The window's « New » reads it too.
 */
export function acted(messages: readonly ChatMessage[]): boolean {
  return messages.some((m) => m.actor === 'user');
}

/** Only what the server is to see: a skipped optional field is absent, not undefined. */
function defined(
  args: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).filter(([, value]) => value !== undefined)
  );
}

function isConversation(card: CapabilityCard): boolean {
  return Object.values(card.fill).includes('history');
}

/** The app's named formats from the server's list (`settings.formats`: name → pattern). */
function formatsOf(
  list: ListResult | null
): Readonly<Record<string, { pattern: string }>> {
  return Object.fromEntries(
    Object.entries(list?.settings.formats ?? {}).map(([name, pattern]) => [
      name,
      { pattern },
    ])
  );
}

/** The framework's rating capability: a rating is a write like any other (idempotency key). */
const RATE = 'rate';

/** The framework's capability listing the visitor's past conversations (read-only). */
const HISTORY = 'history';

/** Most past conversations History lists. */
const HISTORY_ROWS_MAX = 5;

/** The message id of a past conversation's answer (turn `seq`): its rating's key. */
const pastAnswerId = (seq: number) => `past:${seq}:bot`;

/**
 * A past conversation as History opens it: its exchanges as transcript messages (what the visitor
 * said, what the bot answered, each with its turn's `seq`) and the visitor's ratings of them.
 */
function pastView(row: ChatPastConversation): ChatHistoryView {
  const ratings: Record<string, ChatRating> = {};
  const messages = row.messages.flatMap(({ at, seq, text, reply, rating }): ChatMessage[] => {
    const bot = pastAnswerId(seq);
    if (reply && rating) ratings[bot] = rating;
    return [
      ...(text ? [{ id: `past:${seq}:user`, actor: 'user' as const, at, text, seq }] : []),
      ...(reply ? [{ id: bot, actor: 'bot' as const, at, text: reply, seq }] : []),
    ];
  });
  return { at: 'past', contextId: row.contextId, messages, ratings };
}

/** Typed text is open: a step that takes it, a conversation, or what the server's list says. */
function canTypeOf(s: ChatbotState): boolean {
  if (!s.list) return false;
  const flow = s.flow;
  if (flow) {
    if (typeof flow.at !== 'number') return false;
    const kind = flow.steps[flow.at]?.kind;
    return kind !== 'boolean' && kind !== 'files';
  }
  return s.conversation !== null || s.list.typing;
}

/** A summary answer as text: option titles for choices, ✓ / ✗ for a yes-no field. */
function answerText(flow: ChatFlow, field: string): string {
  const value = flow.arguments[field];
  const step = flow.steps.find((s) => s.field === field);
  const titleOf = (v: unknown) =>
    step?.options?.find((o) => Object.is(o.value, v))?.title ?? String(v);
  if (typeof value === 'boolean') return value ? '✓' : '✗';
  if (step?.kind === 'files') return ([value].flat() as AIFileRef[]).map((file) => file.name ?? file.id).join(', ');
  if (Array.isArray(value)) return value.map(titleOf).join(', ');
  return titleOf(value);
}

/** The summary before a write: every answered step, in order, with its kind and format. */
function summaryOf(flow: ChatFlow, list: ListResult): readonly ChatSummaryLine[] {
  return flow.steps
    .filter((step) => flow.arguments[step.field] !== undefined)
    .map((step) => ({
      field: step.field,
      title: step.title,
      value: answerText(flow, step.field),
      kind: step.kind,
      ...(step.format !== undefined ? { format: step.format } : {}),
      textMax: typedTextMax(step, list.settings.textMax),
    }));
}

/**
 * The live part of the turn after `last` (the transcript's last message): the open step as the
 * bot's question, the summary before a write, else [Annuler] while a conversation capability
 * takes every message (never scope buttons: those are the router's `offtopic` / `gibberish` replies'
 * own buttons). On a bot message it joins it; after the visitor's, it is a bot message of its
 * own. Null when nothing is on offer.
 */
function liveOf(s: ChatbotState, last: ChatMessage | undefined): ChatMessage | null {
  const { flow, list } = s;
  if (!last || !list) return null;
  const turn = { actor: 'bot' as const, at: last.at };
  if (flow?.at === 'summary') {
    return {
      ...turn,
      id: `live:summary:${flow.capability}`,
      live: { summary: summaryOf(flow, list), cancel: true },
    };
  }
  if (flow?.at === 'form') {
    const values = formAnswers(flow.steps, flow.arguments);
    const steps = flow.steps.map((step) => askedStep(step, values)).filter((step) => step !== null);
    const title = cardsIn(list)(flow.capability)?.title;
    return {
      ...turn,
      id: `live:form:${flow.capability}`,
      ...(title !== undefined ? { text: title } : {}),
      live: {
        form: {
          steps,
          values,
          ...(last.error !== undefined && last.capability === flow.capability
            ? { failed: { error: last.error, ...(last.text !== undefined ? { text: last.text } : {}) } }
            : {}),
        },
        cancel: true,
      },
    };
  }
  if (flow) {
    const open = flow.steps[flow.at];
    const step = open && askedStep(open, flow.arguments);
    if (!step) return null;
    return {
      ...turn,
      // a refused answer asks again: a new message
      id: `live:step:${step.field}:${flow.invalid}`,
      text: [step.title, step.description].filter((line) => line !== undefined).join('\n'),
      live: { step, cancel: true },
    };
  }
  // [Réessayer] under the failure of a read or a typed message, or under the visitor's message
  // when the page closed before its answer; [Annuler] while a conversation capability takes
  // every message
  const retry = s.failed?.messageId === last.id;
  if (!retry && s.conversation === null) return null;
  const live = {
    ...(retry ? { retry: true as const } : {}),
    ...(s.conversation !== null ? { cancel: true as const } : {}),
  };
  return last.actor === 'bot' ? { ...last, live } : { ...turn, id: `live:${last.id}`, live };
}

/** The live part of the last view built, and what it was built from: one value while they hold. */
type LiveCache = (s: ChatbotState, last: ChatMessage | undefined) => ChatMessage | null;

/** A store's own cache of its live part (one per store: two stores never share it). */
function liveCache(): LiveCache {
  let built: { from: readonly unknown[]; live: ChatMessage | null } | null = null;
  return (s, last) => {
    const from = [s.flow, s.list, s.conversation, s.failed, last];
    if (built && built.from.every((input, i) => input === from[i])) return built.live;
    const live = liveOf(s, last);
    built = { from, live };
    return live;
  };
}

/**
 * What the visitor sees (owner rule 2026-12-10), built here only: the transcript up to its last
 * message whose typing time has come (`getRevealTimes`: the human pace), then the live part of the
 * turn. `loading` while a request runs, a bot message is held, or nothing shows yet (unless the
 * bot is unavailable: nothing is coming). A message shown never hides again (a new conversation
 * starts over). While loading, a live part already on screen stays (its buttons locked by
 * `loading`); a new one waits until the turn is whole, and typing stays open or closed as shown
 * (`canType`: no flicker on every turn; before anything shows, it follows the state).
 *
 * @param s - The state
 * @param now - Epoch ms
 * @param live - The store's live-part cache
 * @returns The view, and when the next held message is due (epoch ms), if one is held
 */
function viewOf(
  s: ChatbotState,
  now: number,
  live: LiveCache
): { view: ChatbotView; due?: number } {
  const times = getRevealTimes(s.messages, getPaceDelay);
  const before = s.view.messages.findIndex((m, i) => m.id !== s.messages[i]?.id);
  const count = Math.max(
    getShownCount(times, now),
    before === -1 ? Math.min(s.view.messages.length, s.messages.length) : before
  );
  const transcript = s.messages.slice(0, count);
  const typing = s.busy || count < s.messages.length;
  const built = live(s, s.messages.at(-1));
  const shown = s.view.messages.findLast((m) => m.live !== undefined);
  // while loading, the live part on screen stays as shown (locked); a new one waits
  const shownLive = typing && built !== null && built.id === shown?.id ? shown : built;
  const messages =
    shownLive === null || (typing && shownLive !== shown)
      ? transcript
      : shownLive.id === transcript.at(-1)?.id
        ? [...transcript.slice(0, -1), shownLive]
        : [...transcript, shownLive];
  const held = times.slice(count);
  const canType = typing && s.view.messages.length > 0 ? s.view.canType : canTypeOf(s);
  return {
    view: {
      messages,
      loading: typing || (messages.length === 0 && s.status !== FEATURE_STATUS.ERROR),
      canType,
    },
    ...(held.length > 0 ? { due: Math.min(...held) } : {}),
  };
}

/** What a capability's client fills take: the routed message, the pressed label, preset arguments. */
interface Fills {
  message?: string;
  label?: string;
  arguments?: Readonly<Record<string, unknown>>;
}

/** Nothing on screen yet: the typing dots only. */
const NO_VIEW: ChatbotView = { messages: [], loading: true, canType: false };

/** No conversation: « New », and a signed-in visitor's dropped at a sign-out or account change. */
const NO_CONVERSATION = {
  contextId: null,
  messages: [],
  flow: null,
  failed: null,
  conversation: null,
  misses: 0,
  ratings: {},
} as const satisfies Partial<ChatbotState>;

/**
 * The window's state that belongs to the account shown: reset by every user change. History's
 * view is the token of its own read (`openHistory` drops an answer finding another value shown),
 * so resetting it also drops a read in flight for the previous user.
 */
const NO_ACCOUNT_WINDOW = {
  historyView: null,
  seen: null,
  reopened: [],
} as const satisfies Partial<ChatbotState>;

/**
 * The store's state and actions (one call per store: its busy count and services are its own).
 * The host injects its services once with `configure` (the way `useAuthStore` receives
 * `setAuthService`).
 */
const chatbotState: StateCreator<ChatbotState & ChatbotActions, [], []> = (set, get) => {
  /** The host's services: using the store before `configure` is the host's bug. */
  const deps = (): ChatbotStoreDeps => {
    const configured = get().deps;
    if (!configured)
      throw new Error(
        '[chatbot] configure() the chatbot store before using it'
      );
    return configured;
  };
  const uuid = () => deps().uuid?.() ?? generateUUID();
  const now = () => deps().now?.() ?? new Date();

  // busy while any request runs: a user change can overlap a call
  let pending = 0;
  /** Whose list the store holds: another tab's write changes `userId` before `setUser` is told. */
  let listUserId: string | null = null;
  /**
   * The files picked in this flow, by the id their reference carries (`AIFileRef.id`): the call
   * sends the references, the bytes go up when the server answers `upload_required`. Never
   * persisted: after a reload before the upload, a file the server asks for is picked again (its
   * step reopens); after the upload the flow's `requestState` stands for them.
   */
  const picked = new Map<string, File>();
  /** A `files` step's answer as the call sends it: one reference per file (one, or an array). */
  const fileArgument = (card: CapabilityCard, field: string, files: readonly (File | AIFileRef)[]): unknown => {
    const refs = files.map((file): AIFileRef => {
      if (!(file instanceof File)) return file;
      const id = uuid();
      picked.set(id, file);
      return { id, name: file.name, mimeType: file.type, size: file.size };
    });
    const properties = isRecord(card.inputSchema.properties) ? card.inputSchema.properties : {};
    return aiFileField(properties[field])?.multiple ? refs : refs[0];
  };
  const busyWhile = async (work: () => Promise<void>): Promise<void> => {
    pending += 1;
    set({ busy: true });
    try {
      await work();
    } finally {
      pending -= 1;
      set({ busy: pending > 0 });
    }
  };

  /**
   * The server logged the visitor's latest messages (a route or call result's `_meta.seq`):
   * those since the bot's last message (an answer or a failure) get that turn's number, their
   * single delivery tick. The request is answered: nothing to send again.
   */
  const acknowledge = (result: { _meta?: { seq: number } }) => {
    set({ failed: null });
    const seq = result._meta?.seq;
    if (seq === undefined) return;
    set((s) => {
      const from = s.messages.findLastIndex((m) => m.actor === 'bot') + 1;
      return {
        messages: s.messages.map((m, i) =>
          i >= from && m.actor === 'user' && m.seq === undefined ? { ...m, seq } : m
        ),
      };
    });
  };

  /** The conversation reached its typed-message cap: typing closes for it. */
  const capReached = () =>
    set((s) => ({
      limitReached: true,
      failed: null,
      ...(s.list ? { list: { ...s.list, typing: false } } : {}),
    }));

  /** A new message, its buttons titled from `list` (the latest by default). */
  const message = (
    m: Omit<ChatMessage, 'id' | 'at'>,
    list: ListResult | null = get().list
  ): ChatMessage => ({
    id: uuid(),
    at: now().toISOString(),
    ...m,
    ...(m.actions ? { actions: titled(m.actions, cardsIn(list)) } : {}),
  });
  const say = (...added: ChatMessage[]) =>
    set((s) => ({ messages: [...s.messages, ...added] }));
  /**
   * A request is sent: kept with the visitor's message until its answer, so a page closed
   * meanwhile offers it again ([Réessayer]) instead of a question left without an answer.
   */
  const sending = (request: UnansweredRequest) =>
    set((s) => {
      const last = s.messages.at(-1);
      return { failed: last ? { ...request, messageId: last.id } : null };
    });
  /**
   * The store's error message. A server failure offers contact; with `request`, it and a request no
   * server answered (no network, too many requests, a page closed meanwhile) offer [Réessayer]:
   * without it a visitor who only presses buttons (a guest) has nothing left to press.
   */
  const fail = (
    error: ChatError,
    extra?: Partial<ChatMessage>,
    request?: UnansweredRequest
  ) => {
    const crashed = error === CHAT_ERROR.SERVER;
    const said = message({
      actor: 'bot',
      error,
      ...(crashed ? { actions: contactOffer() } : {}),
      ...extra,
    });
    say(said);
    const passing = crashed || error === CHAT_ERROR.NETWORK;
    set({ failed: passing && request ? { ...request, messageId: said.id } : null });
  };

  const cardOf = (name: string): CapabilityCard | undefined =>
    get().list?.capabilities.find((c) => c.name === name);

  /** History sent to a conversation capability: model context only, capped by the list. */
  const historyOf = (s: ChatbotState): HistoryItem[] => {
    if (!s.list) return [];
    const { historyItemsMax, historyTextMax } = s.list.settings;
    const items = s.messages.flatMap((m): HistoryItem[] => {
      const text = m.text ?? m.content?.text;
      return text
        ? [
            {
              role: m.actor === 'user' ? 'user' : 'assistant',
              text: text.slice(0, historyTextMax),
            },
          ]
        : [];
    });
    return items.slice(Math.max(0, items.length - historyItemsMax));
  };

  /** One more invalid answer or router miss: true from the list's `invalidAnswerLimit` on. */
  const missed = (): boolean => {
    const misses = get().misses + 1;
    set({ misses });
    const list = get().list;
    return list !== null && misses >= list.settings.invalidAnswerLimit;
  };
  /** The hand-over the bot offers (from the limit on, after a server failure), when the last list holds it. */
  const contactOffer = () => (cardOf(CHAT_CONTACT) ? [{ name: CHAT_CONTACT }] : []);
  /** An invalid answer: from the limit on, the bot says so and offers contact. */
  const miss = () => {
    if (missed()) fail(CHAT_ERROR.INVALID_LIMIT, { actions: contactOffer() });
  };

  /**
   * A signed-in visitor's conversation rebuilt from its stored turns (`ListResult.turns`): each
   * turn's words as their bubble, the server's answer as sent through the live builders (button
   * titles from `list`), both at the turn's time; their ratings by the rebuilt messages' ids.
   */
  const rebuild = (turns: readonly ChatTurn[], list: ListResult) => {
    const entries = transcriptOf(turns, cardsIn(list), uuid);
    const ratings: Record<string, ChatRating> = {};
    for (const { message: m, rating } of entries) if (rating) ratings[m.id] = rating;
    return { messages: entries.map((entry) => entry.message), ratings };
  };

  /**
   * Fetches what this caller may use now. Signed in, a store holding no conversation (or
   * `resume`: a sign-in) gets the server's and rebuilds it; a conversation the visitor has not
   * acted in gets this list's welcome. `restart`: « New ».
   */
  const refresh = async (
    contextId: string | null,
    ask: Pick<ListRequest, 'restart' | 'resume'> = {}
  ): Promise<void> => {
    const { userId } = get();
    const resume = userId !== null && (ask.resume === true || !acted(get().messages));
    let list: ListResult;
    try {
      list = await deps().transport.list({
        contextId,
        language: deps().language(),
        ...(ask.restart ? { restart: true } : {}),
        ...(resume ? { resume: true } : {}),
      });
    } catch (error) {
      errorOf(error);
      // a list read for this visitor stays until a newer one is read (a re-read after a call or
      // on reopen); with none (the first read, a user change) the bot cannot run
      if (!get().list || get().reloading) set({ status: FEATURE_STATUS.ERROR });
      return;
    }
    listUserId = userId;
    set((s) => {
      const read = {
        status: FEATURE_STATUS.READY,
        list,
        limitReached: list.limit === AI_ERROR.SESSION_CAP,
        contextId: list.contextId,
      };
      // the server's copy (asked for) replaces the store's, unless it is empty and the store's
      // is only the welcome (kept in its place)
      const turns = resume ? list.turns : undefined;
      const restored =
        turns && (turns.length > 0 || acted(s.messages)) ? rebuild(turns, list) : null;
      const messages = restored ? restored.messages : s.messages;
      const base = restored
        ? {
            ...read,
            ...NO_CONVERSATION,
            contextId: list.contextId,
            messages,
            ratings: restored.ratings,
            // why: seen already (another page or device): declared shown, the prefix `viewOf`
            // (the one builder of what shows) keeps, so it never types them again, whatever the
            // server's clock
            view: { messages, loading: true },
          }
        : read;
      if (acted(messages)) return base;
      // opened from the launcher's hint, that hint alone is the opening, its buttons titled
      // from the fresh list; else the welcome shown keeps its place (id, time): only its text
      // and buttons follow the list
      const [first] = messages;
      if (first?.hint)
        return {
          ...base,
          messages: [
            first.actions ? { ...first, actions: titled(first.actions, cardsIn(list)) } : first,
          ],
        };
      const welcome = message(
        { actor: 'bot', text: list.welcome.text, actions: list.welcome.actions },
        list
      );
      return {
        ...base,
        messages: [first ? { ...welcome, id: first.id, at: first.at } : welcome],
      };
    });
  };

  /** The flow with other arguments: files dropped, the uploaded ones no longer match. */
  const withArguments = (flow: ChatFlow, args: Record<string, unknown>): ChatFlow => {
    const { requestState, ...kept } = flow;
    const uploaded = flow.steps.every((s) => s.kind !== 'files' || s.field in args || !(s.field in flow.arguments));
    return { ...kept, arguments: args, ...(requestState !== undefined && uploaded ? { requestState } : {}) };
  };

  /**
   * Opens the form, or asks the next missing step its earlier answers call for, or ends on the summary (write) or
   * the call (read-only). An answer that no longer fits them is dropped first.
   */
  const advance = async (
    card: CapabilityCard,
    given: ChatFlow,
    history: HistoryItem[]
  ) => {
    if (card.form) {
      set({ flow: { ...given, at: 'form' } });
      return;
    }
    const flow = withArguments(given, fittingArguments(given.steps, given.arguments));
    const writing = !card.annotations.readOnlyHint;
    const at = flow.steps.findIndex(
      (step) => !(step.field in flow.arguments) && askedStep(step, flow.arguments) !== null
    );
    if (at >= 0) set({ flow: { ...flow, at } });
    else if (writing) set({ flow: { ...flow, at: 'summary' } });
    else await call(card, flow, history, null);
  };

  /** Applies the server's result to the flow and the conversation. */
  const apply = async (
    card: CapabilityCard,
    flow: ChatFlow,
    result: CapabilityResult,
    history: HistoryItem[]
  ) => {
    if (result.resultType === 'complete' && 'isError' in result) {
      const reopened = result.issues
        .map((issue) => ({
          issue,
          at: flow.steps.findIndex(
            (s) => s.field === issue.path && askedStep(s, flow.arguments) !== null
          ),
        }))
        .find(({ at }) => at >= 0);
      if (!reopened) {
        say(...answersOf(card.name, card, result).map((m) => message(m)));
        set({ flow: null });
        return;
      }
      const { issue, at } = reopened;
      const steps = flow.steps.map((s, i) =>
        i === at ? { ...s, invalid: issue.message } : s
      );
      set({ flow: { ...flow, steps, at: flow.at === 'form' ? 'form' : at, invalid: flow.invalid + 1 } });
      miss();
      return;
    }
    if (result.resultType === 'input_required') {
      const requests = Object.values(result.inputRequests);
      const asked = requests.flatMap((r) =>
        stepsFromSchema(r.params.requestedSchema, {}, formatsOf(get().list))
      );
      const fields = new Set(asked.map((s) => s.field));
      say(...answersOf(card.name, card, result).map((m) => message(m)));
      // each requested schema becomes steps: its fields are asked, whatever the arguments held
      await advance(
        card,
        {
          ...flow,
          source: 'input_required',
          steps: [
            ...flow.steps.filter((s) => !fields.has(s.field)),
            ...asked,
          ],
          arguments: Object.fromEntries(
            Object.entries(flow.arguments).filter(
              ([field]) => !fields.has(field)
            )
          ),
        },
        history
      );
      return;
    }
    const { list } = get();
    // a form sent is what the visitor said: their answers, as their message
    const said =
      flow.at === 'form' && list
        ? [
            message({
              actor: 'user',
              text: summaryOf(flow, list).map((line) => line.value).join('\n'),
              ...seqOf(result),
            }),
          ]
        : [];
    set({ flow: null });
    say(...said, ...answersOf(card.name, card, result).map((m) => message(m)));
  };

  /**
   * A file the server asks for is no longer here (picked before a reload): its step reopens, the
   * input changed (no key).
   */
  const reopenFiles = (flow: ChatFlow, fileId: string) => {
    const at = flow.steps.findIndex(
      (s) =>
        s.kind === 'files' &&
        [flow.arguments[s.field]].flat().some((ref) => isRecord(ref) && ref.id === fileId)
    );
    const field = flow.steps[at]!.field;
    const { [field]: _lost, ...rest } = flow.arguments;
    const { requestState: _stale, ...kept } = flow;
    set({
      failed: null,
      flow: {
        ...kept,
        key: null,
        at: flow.at === 'form' ? 'form' : at,
        arguments: rest,
        steps: flow.steps.map((s, i) => (i === at ? { ...s, invalid: 'file' } : s)),
      },
    });
  };

  /**
   * Sends the flow's call, busy until the list is read again; `key` is the [Envoyer] press's key
   * (null for a read-only call).
   */
  const call = async (
    card: CapabilityCard,
    flow: ChatFlow,
    history: HistoryItem[],
    key: string | null
  ): Promise<void> => {
    const contextId = get().contextId;
    if (!contextId) return;
    await busyWhile(async () => {
      // a write keeps its flow while it runs, with this press's key: a network retry of this
      // press reuses it, even after a reload. A read-only call keeps no flow while it runs
      // (nothing is asked meanwhile): [Réessayer] sends it again.
      set({ flow: key === null ? null : { ...flow, key } });
      if (key === null) sending({ flow, history });
      const body: CapabilityCall = {
        contextId,
        language: deps().language(),
        arguments: defined(flow.arguments),
        ...(isConversation(card) ? { history } : {}),
        ...(flow.label !== undefined ? { label: flow.label } : {}),
        ...(flow.requestState !== undefined ? { requestState: flow.requestState } : {}),
      };
      try {
        let sent = flow;
        let result = await deps().transport.call(
          card.name,
          body,
          key ?? undefined
        );
        if (result.resultType === 'upload_required') {
          // the files go up, then the same call again with the server's state (MCP files extension)
          const lost = result.uploads.find((target) => !picked.has(target.fileId));
          if (lost) {
            reopenFiles(flow, lost.fileId);
            return;
          }
          await Promise.all(
            result.uploads.map((target) => deps().transport.upload(target, picked.get(target.fileId)!))
          );
          // stored: every later call of this flow (an `input_required` round, a retry, after a
          // reload) sends the state, never the bytes again
          sent = { ...flow, requestState: result.requestState };
          set({ flow: key === null ? null : { ...sent, key } });
          result = await deps().transport.call(
            card.name,
            { ...body, requestState: result.requestState },
            key ?? undefined
          );
          if (result.resultType === 'upload_required')
            throw new Error(`[chatbot] ${card.name} asked for its files again after their upload`);
        }
        acknowledge(result);
        await apply(card, { ...sent, key: null }, result, history);
      } catch (error) {
        const failed = errorOf(error);
        // a write is sent again from its summary, a read by [Réessayer]
        fail(failed, { capability: card.name }, key === null ? { flow, history } : undefined);
        // a write stays on its summary for another press, with this press's key: the retry of the
        // same input is the same request (the server runs it at most once, and a failure releases
        // the key); a key the server holds for another input is dropped. A read-only call has
        // nothing to resend.
        set({
          flow:
            key === null
              ? null
              : { ...(get().flow ?? flow), key: failed === CHAT_ERROR.KEY_REUSED ? null : key },
        });
      }
      await refresh(get().contextId);
    });
  };

  /**
   * Starts a capability. A browser capability runs only on a press (`pressed`); reached by
   * typed text it is shown as a button, the router's answer (`turn`: its seq, so it is rated
   * like any answer). Others get their client fills, then steps or the call.
   */
  const start = async (
    name: string,
    fills: Fills,
    history: HistoryItem[],
    pressed: boolean,
    turn: { seq?: number } = {}
  ): Promise<void> => {
    const card = cardOf(name);
    if (!card) {
      // not in the last list: this caller may not use it now
      fail(CHAT_ERROR.FORBIDDEN, { capability: name });
      return;
    }
    // one flow at a time: the files of the last one are not sent again
    picked.clear();
    if (card.browser) {
      if (!pressed) {
        say(message(buttonOf(name, turn)));
        return;
      }
      const handler = deps().browser(name);
      if (!handler)
        throw new Error(
          `[chatbot] no browser handler for capability "${name}"`
        );
      handler(fills.arguments ?? {});
      return;
    }
    const context = deps().context();
    const values: Readonly<Record<ClientFill, string | undefined>> = {
      message: fills.message,
      history: fills.message,
      label: fills.label,
      page: context.page,
      appVersion: context.appVersion,
    };
    const args: Record<string, unknown> = { ...fills.arguments };
    for (const [field, fill] of Object.entries(card.fill)) {
      const value = values[fill];
      if (value !== undefined && !(field in args)) args[field] = value;
    }
    set({
      conversation: isConversation(card)
        ? { name, ...(fills.arguments ? { arguments: fills.arguments } : {}) }
        : null,
    });
    const asked = stepsFromSchema(card.inputSchema, {}, formatsOf(get().list))
      .filter((step) => step.required || step.requiredWhen || step.field in args || step.kind === 'files')
      // the button said which (a form opened from an order): that choice alone
      .map((step) => {
        const given = card.form && pressed ? step.options?.filter((o) => Object.is(o.value, args[step.field])) : undefined;
        return step.kind === 'enum' && given?.length ? { ...step, options: given } : step;
      });
    await advance(
      card,
      {
        capability: name,
        source: 'input',
        arguments: args,
        // required fields and file pickers are asked (the server never asks for a file); filled
        // ones stay as steps for the pencil
        steps: asked,
        at: 0,
        invalid: 0,
        key: null,
        ...(fills.label !== undefined ? { label: fills.label } : {}),
      },
      history
    );
  };

  /** The open step's answer: typed, a pressed option, or [Passer] (undefined). */
  const answer = async (
    raw: unknown,
    history: HistoryItem[]
  ): Promise<void> => {
    const flow = get().flow;
    if (!flow || typeof flow.at !== 'number') return;
    const card = cardOf(flow.capability);
    const at = flow.at;
    const open = flow.steps[at];
    const step = open && askedStep(open, flow.arguments);
    if (!card || !open || !step) {
      fail(CHAT_ERROR.FORBIDDEN, { capability: flow.capability });
      set({ flow: null });
      return;
    }
    const check = checkAnswer(step, raw);
    if (!check.ok) {
      const steps = flow.steps.map((s, i) =>
        i === at ? { ...s, invalid: check.reason } : s
      );
      set({ flow: { ...flow, steps, invalid: flow.invalid + 1 } });
      miss();
      return;
    }
    const { invalid: _answered, ...cleared } = open;
    const files = step.kind === 'files';
    const value =
      files && Array.isArray(check.value) ? fileArgument(card, step.field, check.value as File[]) : check.value;
    // new files, or none any more: the uploaded ones no longer match (`upload_required` again)
    const { requestState: _uploaded, ...kept } = flow;
    await advance(
      card,
      {
        ...(files ? kept : flow),
        steps: flow.steps.map((s, i) => (i === at ? cleared : s)),
        arguments: { ...flow.arguments, [step.field]: value },
      },
      history
    );
  };

  /**
   * An answer given or changed on the form: kept as given, checked on [Envoyer]; but files at
   * once (one that cannot go is refused, the others stay). An edited input is another request.
   */
  const fillForm = (field: string, raw: unknown) => {
    const { flow, list } = get();
    const step = flow?.steps.find((s) => s.field === field);
    const card = flow && cardOf(flow.capability);
    if (!flow || flow.at !== 'form' || !step || !card || !list) return;
    const { requestState, ...kept } = flow;
    const { invalid: _answered, ...cleared } = step;
    const files = step.kind === 'files' ? ([raw].flat() as (File | AIFileRef)[]) : null;
    const check = files?.length ? checkAnswer(step, files) : null;
    if (check?.ok === false) {
      const steps = flow.steps.map((s) => (s === step ? { ...s, invalid: check.reason } : s));
      set({ flow: { ...flow, steps } });
      return;
    }
    const value =
      typeof raw === 'string' ? raw.slice(0, typedTextMax(step, list.settings.textMax)) : raw;
    const { [field]: _last, ...others } = flow.arguments;
    set({
      flow: {
        ...kept,
        // new files, or none any more: the uploaded ones no longer match (`upload_required` again)
        ...(requestState !== undefined && !files ? { requestState } : {}),
        key: null,
        steps: flow.steps.map((s) => (s === step ? cleared : s)),
        arguments: files
          ? { ...others, ...(files.length > 0 ? { [field]: fileArgument(card, field, files) } : {}) }
          : { ...others, [field]: value },
      },
    });
  };

  /** The form's answers checked together: the flow to send, or the form with each refusal's reason. */
  const checkForm = (flow: ChatFlow): { ok: boolean; flow: ChatFlow } => {
    const args = formAnswers(flow.steps, flow.arguments);
    let ok = true;
    const steps = flow.steps.map((step) => {
      const { invalid: _answered, ...cleared } = step;
      const asked = askedStep(step, args);
      if (!asked) return cleared;
      const check = checkAnswer(asked, args[step.field]);
      if (check.ok) {
        args[step.field] = check.value;
        return cleared;
      }
      ok = false;
      return { ...cleared, invalid: check.reason };
    });
    return { ok, flow: ok ? { ...withArguments(flow, args), steps } : { ...flow, steps } };
  };

  /** [Envoyer]: a new key for this press, or the key of the press the network lost (a retry). */
  const submit = async (history: HistoryItem[]): Promise<void> => {
    const flow = get().flow;
    if (!flow || typeof flow.at === 'number') return;
    const card = cardOf(flow.capability);
    if (!card) {
      fail(CHAT_ERROR.FORBIDDEN, { capability: flow.capability });
      set({ flow: null });
      return;
    }
    if (flow.at === 'form') {
      const checked = checkForm(flow);
      set({ flow: checked.flow });
      if (checked.ok) await call(card, checked.flow, history, flow.key ?? uuid());
      return;
    }
    await call(card, flow, history, flow.key ?? uuid());
  };

  /** Free text outside a flow and a conversation: the server's router decides. */
  const route = async (
    text: string,
    history: HistoryItem[]
  ): Promise<void> => {
    const contextId = get().contextId;
    if (!contextId) return;
    sending({ text, history });
    let result;
    try {
      result = await deps().transport.route({
        contextId,
        language: deps().language(),
        text,
      });
    } catch (error) {
      // past the cap (a stale window): typing closes, the notice says why, no failure message
      if (error instanceof DoNotDevError && error.details?.serverCode === AI_ERROR.SESSION_CAP)
        capReached();
      else fail(errorOf(error), undefined, { text, history });
      return;
    }
    acknowledge(result);
    if (result.limit === AI_ERROR.SESSION_CAP) capReached();
    if (result.outcome === 'capability') {
      await start(
        result.name,
        { message: text, ...(result.arguments ? { arguments: result.arguments } : {}) },
        history,
        false,
        seqOf(result)
      );
      return;
    }
    // from the limit on, the contact offer joins the router's reply (one reply, one bubble)
    const offer = missed()
      ? contactOffer().filter((o) => !result.actions.some((a) => a.name === o.name))
      : [];
    say(message(replyOf(result, offer)));
    const typing = result.typing;
    set((s) => (s.list ? { list: { ...s.list, typing } } : {}));
  };

  /** [Réessayer]: the unanswered request, sent again; its error message, if any, leaves the log. */
  const again = async (): Promise<void> => {
    const { failed, messages } = get();
    const last = messages.at(-1);
    if (!failed || last?.id !== failed.messageId) return;
    set({ failed: null, ...(last.error !== undefined ? { messages: messages.slice(0, -1) } : {}) });
    if ('text' in failed) {
      await busyWhile(() => route(failed.text, failed.history));
      return;
    }
    const card = cardOf(failed.flow.capability);
    if (!card) {
      fail(CHAT_ERROR.FORBIDDEN, { capability: failed.flow.capability });
      return;
    }
    await call(card, failed.flow, failed.history, null);
  };

  /** Controls are off while busy and before the first list. */
  const idle = () => !get().busy && get().list !== null;

  /**
   * Rates turn `seq` (the `rate` capability): of this conversation, or of `past`, one of the
   * visitor's past conversations. A call like any other: refused while busy, busy while it runs.
   * False when not recorded (the failure is the store's error message).
   */
  const rateTurn = async (
    seq: number,
    value: ChatRating | null,
    past?: string
  ): Promise<boolean> => {
    const contextId = get().contextId;
    if (!contextId || !idle()) return false;
    let recorded = false;
    await busyWhile(async () => {
      let result: CapabilityResult;
      try {
        result = await deps().transport.call(
          RATE,
          {
            contextId,
            language: deps().language(),
            // a withdrawn rating sends no value (the capability's value is optional)
            arguments: {
              seq,
              ...(value ? { value } : {}),
              ...(past !== undefined ? { contextId: past } : {}),
            },
          },
          uuid()
        );
      } catch (error) {
        fail(errorOf(error), { capability: RATE });
        return;
      }
      if (result.resultType === 'complete' && 'isError' in result) {
        fail(CHAT_ERROR.SERVER, {
          text: result.issues.map((issue) => issue.message).join('\n'),
          capability: RATE,
        });
        return;
      }
      recorded = true;
    });
    return recorded;
  };

  return {
    status: FEATURE_STATUS.INITIALIZING,
    busy: false,
    reloading: false,
    limitReached: false,
    userId: null,
    contextId: null,
    list: null,
    messages: [],
    flow: null,
    failed: null,
    conversation: null,
    misses: 0,
    ratings: {},
    closedAt: null,
    opened: false,
    teaserShown: false,
    historyView: null,
    seen: null,
    reopened: [],
    dictation: { status: 'idle', support: {} },
    view: NO_VIEW,
    deps: null,

    configure: (configured) => set({ deps: configured }),

    open: async (hint) => {
      // the first opening shows the list read in the background: nothing to read again, unless
      // another tab changed the visitor or emptied the conversation since
      const { opened, list, userId, messages } = get();
      const prepared =
        !opened &&
        list !== null &&
        listUserId === userId &&
        (hint !== undefined || messages.length > 0);
      set({ closedAt: null, opened: true, teaserShown: false });
      // the hint opens the conversation as the bot's first message, in place of a welcome the
      // visitor never saw (the one read in the background, or the one that read will bring)
      if (hint !== undefined && !acted(get().messages))
        set({
          messages: [
            message({
              actor: 'bot',
              text: hint.text,
              ...(hint.actions ? { actions: hint.actions } : {}),
              hint: true,
            }),
          ],
        });
      if (!prepared) await get().retry();
    },

    retry: async () => {
      if (get().busy) return;
      await busyWhile(() => refresh(get().contextId));
    },

    close: () => set({ closedAt: now().toISOString() }),

    send: async (raw) => {
      const s = get();
      if (!idle() || !s.list) return;
      const asked = typeof s.flow?.at === 'number' ? s.flow.steps[s.flow.at] : undefined;
      const text = raw.trim().slice(0, typedTextMax(asked, s.list.settings.textMax));
      if (!text) return;
      const history = historyOf(s);
      say(message({ actor: 'user', text }));
      // a step's answer is local (busy only when it ends on a call): the field keeps its focus
      if (s.flow) await answer(text, history);
      else if (s.conversation)
        await start(
          s.conversation.name,
          { message: text, ...(s.conversation.arguments ? { arguments: s.conversation.arguments } : {}) },
          history,
          false
        );
      else await busyWhile(() => route(text, history));
    },

    choose: async (choice: ChatPress) => {
      if (!idle()) return;
      const history = historyOf(get());
      switch (choice.kind) {
        case 'action': {
          const { action, from } = choice;
          // a press of buttons the pencil brought back: they go again (the press is the answer)
          if (from)
            set((s) => ({ reopened: s.reopened.filter((id) => id !== from.messageId) }));
          // a host's own button (a teaser's start) may come untitled
          const label = action.title ?? cardOf(action.name)?.title;
          const fills: Fills = {
            ...(label !== undefined ? { label } : {}),
            ...(action.arguments ? { arguments: action.arguments } : {}),
          };
          // the press is the visitor's message: the pressed title (and the button it came from)
          if (label !== undefined)
            say(
              message({
                actor: 'user',
                text: label,
                ...(from ? { pressed: from } : {}),
              })
            );
          await start(action.name, fills, history, true);
          return;
        }
        case 'option': {
          const flow = get().flow;
          const step = typeof flow?.at === 'number' ? flow.steps[flow.at] : undefined;
          const picked = (Array.isArray(choice.value) ? choice.value : [choice.value])
            .map((value) => step?.options?.find((o) => Object.is(o.value, value))?.title)
            .filter((title) => title !== undefined);
          if (picked.length > 0) say(message({ actor: 'user', text: picked.join(', ') }));
          await answer(choice.value, history);
          return;
        }
        case 'skip':
          await answer(undefined, history);
          return;
        case 'fill':
          fillForm(choice.field, choice.value);
          return;
        case 'submit':
          await submit(history);
          return;
        case 'retry':
          await again();
      }
    },

    edit: async (field, text) => {
      const { flow, list } = get();
      if (!idle() || !flow || !list) return;
      const at = flow.steps.findIndex((s) => s.field === field);
      if (at < 0) return;
      // an edited input is another request: its [Envoyer] takes a new key
      set({ flow: { ...flow, at, key: null } });
      // edited in place: the new answer, checked like a typed one (no new message)
      if (text !== undefined)
        await answer(
          text.trim().slice(0, typedTextMax(flow.steps[at], list.settings.textMax)),
          historyOf(get())
        );
    },

    cancel: () => {
      if (!idle()) return;
      set({ flow: null, conversation: null });
    },

    restart: async () => {
      if (!idle()) return;
      set({ ...NO_CONVERSATION, historyView: null });
      // the new conversation is the visitor's at once (signed in: continued on reload and on
      // their other devices, opening alone or not)
      await busyWhile(() => refresh(null, { restart: true }));
    },

    rate: async (messageId, value) => {
      const rated = get().messages.find((m) => m.id === messageId);
      if (!rated || rated.actor !== 'bot' || rated.seq === undefined) return;
      if (!(await rateTurn(rated.seq, value))) return;
      // shown once recorded: the server is the only door
      set((s) => {
        const ratings = Object.fromEntries(
          Object.entries(s.ratings).filter(([id]) => id !== messageId)
        );
        return {
          ratings: value ? { ...ratings, [messageId]: value } : ratings,
        };
      });
    },

    ratePast: async (seq, value) => {
      const shown = get().historyView;
      if (shown?.at !== 'past' || !(await rateTurn(seq, value, shown.contextId))) return;
      const id = pastAnswerId(seq);
      // shown once recorded, in that conversation while it is the one shown
      set((s) => {
        const current = s.historyView;
        if (current?.at !== 'past' || current.contextId !== shown.contextId) return {};
        const { [id]: _, ...ratings } = current.ratings;
        return {
          historyView: { ...current, ratings: value ? { ...ratings, [id]: value } : ratings },
        };
      });
    },

    openHistory: async () => {
      const contextId = get().contextId;
      if (!contextId) return;
      // this read's own value: a read answered after the visitor moved on (back, « New »,
      // another read) finds another one shown and is dropped
      const reading: ChatHistoryView = { at: 'list', rows: null, failed: false };
      set({ historyView: reading });
      const shown = (historyView: ChatHistoryView) => {
        if (get().historyView === reading) set({ historyView });
      };
      let result: CapabilityResult;
      try {
        result = await deps().transport.call(HISTORY, {
          contextId,
          language: deps().language(),
          arguments: {},
        });
      } catch (error) {
        shown({ at: 'list', rows: [], failed: true });
        // a refusal or no server is History's notice; anything else is a bug and propagates
        errorOf(error);
        return;
      }
      // why: the server checked structuredContent against the history capability's outputSchema
      const conversations =
        result.resultType === 'complete' && 'structuredContent' in result
          ? (result.structuredContent as { conversations: readonly ChatPastConversation[] })
              .conversations
          : [];
      const rows = conversations
        .filter((row) => row.contextId !== contextId && row.messages.length > 0)
        .slice(0, HISTORY_ROWS_MAX);
      shown({ at: 'list', rows, failed: false });
    },

    showPast: (contextId) => {
      const shown = get().historyView;
      const row = shown?.at === 'list' ? shown.rows?.find((r) => r.contextId === contextId) : undefined;
      if (row) set({ historyView: pastView(row) });
    },

    closeHistory: () => set({ historyView: null }),

    see: (messageId) => set({ seen: messageId }),

    reopen: (messageId) => set((s) => ({ reopened: [...s.reopened, messageId] })),

    setDictation: (status, support) =>
      set((s) => ({
        dictation: { status, support: { ...s.dictation.support, ...support } },
      })),

    showTeaser: (shown) => set({ teaserShown: shown }),

    setUser: async (userId) => {
      const { userId: stored, list, busy } = get();
      const previous = list === null ? stored : listUserId;
      // the visitor is known: their first list is read in the background, before any opening
      if (userId === previous) {
        if (list === null && !busy) await get().retry();
        return;
      }
      // a sign-out (or another account) drops the account's conversation: a guest one starts
      // empty; a sign-in presents the guest's context, which the server adopts and continues
      // when they acted in it (else their latest conversation)
      // the account's window state (History, last seen, pencil buttons, a dictation under way)
      // goes with every user change, a read in flight for the previous user with it; the
      // dictation's per-language device support stays (the device's, not the account's)
      set((s) => ({
        userId,
        // why: the page's first list is no change of visitor: the launcher stays usable
        reloading: list !== null,
        ...NO_ACCOUNT_WINDOW,
        dictation: { status: 'idle', support: s.dictation.support },
        ...(previous === null ? {} : NO_CONVERSATION),
      }));
      try {
        await busyWhile(() =>
          refresh(get().contextId, userId === null ? {} : { resume: true })
        );
      } finally {
        set({ reloading: false });
      }
    },
  };
};

/**
 * What a persisted store keeps (the page's bot). Signed in: nothing of the conversation (the
 * server's copy), so another tab's write never touches this one's. A guest's once they acted
 * (`acted`); before, the stored copy is no conversation, so a reload or another tab reads a new
 * welcome in its own language.
 */
function persisted({
  userId,
  contextId,
  messages,
  flow,
  failed,
  conversation,
  misses,
  ratings,
}: ChatbotState & ChatbotActions): Partial<ChatbotState & ChatbotActions> {
  return userId !== null
    ? { userId }
    : acted(messages)
      ? { userId, contextId, messages, flow, failed, conversation, misses, ratings }
      : { userId, ...NO_CONVERSATION };
}

function sameView(a: ChatbotView, b: ChatbotView): boolean {
  return (
    a.loading === b.loading &&
    a.canType === b.canType &&
    a.messages.length === b.messages.length &&
    a.messages.every((message, i) => message === b.messages[i])
  );
}

/**
 * Keeps a store's view ({@link viewOf}) built: once the state settled after a change (one
 * microtask: the steps of one action, such as the visitor's message then `busy`, never show
 * apart), and when a held message is due (the store's own pace timer).
 */
function exposeView(store: ChatbotStore): void {
  const live = liveCache();
  let paceTimer: ReturnType<typeof setTimeout> | undefined;
  let exposing = false;
  const expose = (): void => {
    clearTimeout(paceTimer);
    const state = store.getState();
    const { view, due } = viewOf(state, Date.now(), live);
    if (due !== undefined) paceTimer = setTimeout(expose, Math.max(0, due - Date.now()));
    if (!sameView(view, state.view)) store.setState({ view });
  };
  store.subscribe(() => {
    if (exposing) return;
    exposing = true;
    queueMicrotask(() => {
      exposing = false;
      expose();
    });
  });
  // a restored conversation (persist hydrates before this subscription)
  expose();
}

/** Options of {@link createChatbotStore}. */
export interface ChatbotStoreOptions {
  /**
   * Storage key: the store is the page's named singleton (`createDoNotDevStore`), a guest's
   * conversation persisted under this key once they acted and kept in step across the browser's
   * tabs. Absent: an independent store in memory only (nothing stored, no tab sync), as many as
   * asked.
   */
  persist?: string;
  /**
   * Registers the store as the page's bot runtime: what `useChatbot` reads outside a
   * `ChatbotRuntimeProvider`. Default false: only the page's own bot registers.
   */
  register?: boolean;
}

/**
 * Builds a headless chatbot store (the `useAuth` pattern: React reads it through selectors,
 * non-React hosts through `getState` / `subscribe`). Each store is independent: its state, its
 * busy count, its pace timer and its view cache are its own. The page's bot is
 * `createChatbotStore({ persist: 'dndev-ai-chatbot-v2', register: true })` (`useChatbotStore`);
 * an admin test pane builds one in memory and provides it with `ChatbotRuntimeProvider`.
 * Configure it (`configure`) before any other action.
 *
 * @param options - Persistence and registration (default: in memory, not registered)
 * @returns The store
 *
 * @example
 * ```ts
 * const store = createChatbotStore();
 * store.getState().configure({
 *   transport: createCallableTransport(),
 *   language: () => i18n.language,
 *   context: () => ({ page: location.pathname }),
 *   browser: () => undefined,
 * });
 * await store.getState().open();
 * ```
 */
export function createChatbotStore(options: ChatbotStoreOptions = {}): ChatbotStore {
  const { persist, register = false } = options;
  // why: `createDoNotDevStore` is the framework's named singleton (one store per name, its
  // persistence and tab sync); an independent store is a plain zustand store
  const store: ChatbotStore =
    persist === undefined
      ? create<ChatbotState & ChatbotActions>()(chatbotState)
      : createDoNotDevStore<ChatbotState & ChatbotActions>({
          name: persist,
          lifecycle: false,
          createStore: chatbotState,
          persistOptions: { name: persist, syncAcrossTabs: true, partialize: persisted },
        });
  exposeView(store);
  if (register) registerChatbotRuntime(chatbotRuntimeOf(store));
  return store;
}

/** One runtime per store: its selector's cached objects stay stable for its readers. */
const runtimes = new WeakMap<ChatbotStore, ChatbotRuntime>();

/**
 * A store as a bot runtime (the store and its `ChatbotAPI` selector), the value
 * `ChatbotRuntimeProvider` takes. The same object for the same store.
 *
 * @param store - A store of {@link createChatbotStore}
 * @returns Its runtime
 */
export function chatbotRuntimeOf(store: ChatbotStore): ChatbotRuntime {
  const known = runtimes.get(store);
  if (known) return known;
  const runtime: ChatbotRuntime = { store, select: createChatbotSelect(store.getState) };
  runtimes.set(store, runtime);
  return runtime;
}
