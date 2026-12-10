// packages/features/ai/src/chatbot/store/store.ts

/**
 * @fileoverview Headless chatbot store (one `createDoNotDevStore` singleton)
 * @description The chatbot's single source of truth: the conversation, the open flow and the
 * server's last `list`, and what the visitor sees of them (`view`). It owns no rule the server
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
 *   still missing, in schema order (`stepsFromSchema`). An optional field is never asked up
 *   front: the server asks for it with `input_required` when it needs it. Then a read-only
 *   capability is called; a writing one ends on a summary with [Envoyer], [Annuler] and a pencil
 *   per field.
 * - One UUIDv4 idempotency key per [Envoyer] input: a press after a failure resends it with the
 *   same key; a pencil (an edited input) or a key-reused refusal drops it. A pencil reopens its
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
 *   the capped history, until [Annuler].
 * - Busy while a request runs (a call, a route, a rating, the list): every action but
 *   `configure`, `setUser`, `close` and `history` is refused meanwhile. A step answered locally is
 *   never busy, so the widget's field never turns disabled under the visitor's typing.
 * - The list is fetched on open, after each call and on every user change; the server's adoption
 *   rule decides the context. A read-only call runs with no flow: nothing is asked meanwhile, and a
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
 * @version 0.2.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import {
  AI_ERROR,
  CHAT_ERROR,
  createDoNotDevStore,
  DoNotDevError,
  ERROR_CODES,
  FEATURE_STATUS,
  generateUUID,
} from '@donotdev/core';
import type {
  Action,
  CapabilityCall,
  CapabilityCard,
  CapabilityResult,
  ChatPress,
  ChatContent,
  ChatError,
  ChatMessage,
  ChatPastConversation,
  ChatRating,
  ChatSummaryLine,
  ChatTurn,
  ClientFill,
  HistoryItem,
  ListRequest,
  ListResult,
  RouteResult,
} from '@donotdev/core';

import { getPaceDelay, getRevealTimes, getShownCount } from '../react/helpers';
import { checkAnswer, isRecord, stepsFromSchema, typedTextMax } from './steps';
import { CHAT_CONTACT } from './types';
import type {
  ChatFlow,
  ChatbotActions,
  ChatbotState,
  ChatbotStore,
  ChatbotStoreDeps,
  ChatbotView,
} from './types';

/** The server codes the store tells apart (`ERROR_CODES`, `AI_ERROR`); any other is `server`. */
const ERROR_OF: Readonly<Record<string, ChatError>> = {
  [ERROR_CODES.PERMISSION_DENIED]: CHAT_ERROR.FORBIDDEN,
  [AI_ERROR.IN_PROGRESS]: CHAT_ERROR.IN_PROGRESS,
  [AI_ERROR.KEY_REUSED]: CHAT_ERROR.KEY_REUSED,
};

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

/** Each button with its title: its own, else its capability's in `list` (the visitor's language). */
function titled(actions: readonly Action[], list: ListResult | null): readonly Action[] {
  return actions.map((action) => {
    const title = action.title ?? list?.capabilities.find((c) => c.name === action.name)?.title;
    return title === undefined || title === action.title ? action : { ...action, title };
  });
}

/** The turn number the server logged for a result (`_meta.seq`): what a rating names. */
function seqOf(result: { _meta?: { seq: number } }): { seq?: number } {
  return result._meta ? { seq: result._meta.seq } : {};
}

/** A bot message before the store gives it its id and time (`message`). */
type BotMessage = Omit<ChatMessage, 'id' | 'at'>;

/**
 * The bot's messages for a capability's result, built the same live (`apply`) and when a
 * signed-in visitor's conversation is rebuilt from its stored turns: a refusal no step takes as
 * a server error with the issues' messages; each `input_required` request's message; else the
 * answer (the card's done text, the task, or the content, follow-up buttons and « Anything
 * else? » of a completed write). The result's turn number (`_meta.seq`) is what a rating names.
 *
 * @param capability - The capability called
 * @param card - Its card in the list (absent on a rebuild when the caller may not use it now)
 * @param result - The server's result
 * @returns The messages, before `message` titles their buttons
 */
function answersOf(
  capability: string,
  card: CapabilityCard | undefined,
  result: CapabilityResult
): BotMessage[] {
  const turn = { capability, ...seqOf(result) };
  if (result.resultType === 'complete' && 'isError' in result)
    return [
      {
        actor: 'bot',
        error: CHAT_ERROR.SERVER,
        text: result.issues.map((issue) => issue.message).join('\n'),
        ...turn,
      },
    ];
  if (result.resultType === 'input_required')
    return Object.values(result.inputRequests).map((r): BotMessage => ({
      actor: 'bot',
      text: r.params.message,
      ...turn,
    }));
  return [
    {
      actor: 'bot',
      ...turn,
      ...(card?.doneText !== undefined ? { text: card.doneText } : {}),
      ...(result.resultType === 'task'
        ? { task: result.task }
        : {
            // a completed write closes its send: the bot asks « Anything else? »
            ...(card?.annotations.readOnlyHint === false ? { followUp: true as const } : {}),
            // why: the server checked structuredContent against the capability's outputSchema
            ...(isRecord(result.structuredContent)
              ? { content: result.structuredContent as ChatContent }
              : {}),
            ...(result.actions ? { actions: result.actions } : {}),
          }),
    },
  ];
}

/** The router's fixed reply to a typed text (any outcome but a capability), with `offer` joined. */
function replyOf(
  result: Exclude<RouteResult, { outcome: 'capability' }>,
  offer: readonly Action[] = []
): BotMessage {
  return { actor: 'bot', text: result.text, actions: [...result.actions, ...offer], ...seqOf(result) };
}

/** A browser capability reached by typed text: its button, the router's answer (rated like any). */
function buttonOf(name: string, turn: { seq?: number }): BotMessage {
  return { actor: 'bot', capability: name, actions: [{ name }], ...turn };
}

/**
 * The bot's messages of one stored turn (a signed-in visitor's conversation rebuilt): the server's
 * answer as sent, through the live builders, its turn number put back as `_meta.seq`. An error
 * answer carries no number (as live); a routed capability shows only a browser one's button (the
 * others answered in their own call's turn).
 */
function storedAnswersOf(turn: ChatTurn, list: ListResult): BotMessage[] {
  const sent = turn.message;
  const cardIn = (name: string | null) => list.capabilities.find((c) => c.name === name);
  if ('error' in sent)
    return [
      {
        actor: 'bot',
        error: ERROR_OF[sent.code] ?? CHAT_ERROR.SERVER,
        ...(turn.capability !== null ? { capability: turn.capability } : {}),
      },
    ];
  const meta = { _meta: { seq: turn.seq } };
  if ('outcome' in sent) {
    if (sent.outcome !== 'capability') return [replyOf({ ...sent, ...meta })];
    return cardIn(sent.name)?.browser ? [buttonOf(sent.name, { seq: turn.seq })] : [];
  }
  if (turn.capability === null)
    throw new Error(`[chatbot] stored turn ${turn.seq} answers a call but names no capability`);
  return answersOf(turn.capability, cardIn(turn.capability), { ...sent, ...meta });
}

/** The framework's rating capability: a rating is a write like any other (idempotency key). */
const RATE = 'rate';

/** The framework's capability listing the visitor's past conversations (read-only). */
const HISTORY = 'history';

/** A summary answer as text: option titles for choices, ✓ / ✗ for a yes-no field. */
function answerText(flow: ChatFlow, field: string): string {
  const value = flow.arguments[field];
  const step = flow.steps.find((s) => s.field === field);
  const titleOf = (v: unknown) =>
    step?.options?.find((o) => Object.is(o.value, v))?.title ?? String(v);
  if (typeof value === 'boolean') return value ? '✓' : '✗';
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
 * takes every message (never scope buttons: those are the router's `clarify` / `offtopic` replies'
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
  if (flow) {
    const step = flow.steps[flow.at];
    if (!step) return null;
    return {
      ...turn,
      // a refused answer asks again: a new message
      id: `live:step:${step.field}:${flow.invalid}`,
      text: [step.title, step.description].filter((line) => line !== undefined).join('\n'),
      live: { step, cancel: true },
    };
  }
  // [Annuler] while a conversation capability takes every message
  if (s.conversation === null) return null;
  const live = { cancel: true as const };
  return last.actor === 'bot' ? { ...last, live } : { ...turn, id: `live:${last.id}`, live };
}

/** The last live part built and what it was built from: one value while they hold. */
let liveBuilt: {
  from: readonly unknown[];
  live: ChatMessage | null;
} | null = null;

function liveCached(s: ChatbotState, last: ChatMessage | undefined): ChatMessage | null {
  const from = [s.flow, s.list, s.conversation, last];
  if (liveBuilt && liveBuilt.from.every((input, i) => input === from[i])) return liveBuilt.live;
  const live = liveOf(s, last);
  liveBuilt = { from, live };
  return live;
}

/**
 * What the visitor sees (owner rule 2026-12-10), built here only: the transcript up to its last
 * message whose typing time has come (`getRevealTimes`: the human pace), then the live part of the
 * turn. `loading` while a request runs, a bot message is held, or nothing shows yet. A message
 * shown never hides again (a new conversation starts over). While loading, a live part already on
 * screen stays (its buttons locked by `loading`); a new one waits until the turn is whole.
 *
 * @param s - The state
 * @param now - Epoch ms
 * @returns The view, and when the next held message is due (epoch ms), if one is held
 */
function viewOf(s: ChatbotState, now: number): { view: ChatbotView; due?: number } {
  const times = getRevealTimes(s.messages, getPaceDelay);
  const before = s.view.messages.findIndex((m, i) => m.id !== s.messages[i]?.id);
  const count = Math.max(
    getShownCount(times, now),
    before === -1 ? Math.min(s.view.messages.length, s.messages.length) : before
  );
  const transcript = s.messages.slice(0, count);
  const typing = s.busy || count < s.messages.length;
  const built = liveCached(s, s.messages.at(-1));
  const shown = s.view.messages.findLast((m) => m.live !== undefined);
  // while loading, the live part on screen stays as shown (locked); a new one waits
  const live = typing && built !== null && built.id === shown?.id ? shown : built;
  const messages =
    live === null || (typing && live !== shown)
      ? transcript
      : live.id === transcript.at(-1)?.id
        ? [...transcript.slice(0, -1), live]
        : [...transcript, live];
  const held = times.slice(count);
  return {
    view: { messages, loading: typing || messages.length === 0 },
    ...(held.length > 0 ? { due: Math.min(...held) } : {}),
  };
}

/** What a capability's client fills take: the routed message, the pressed label, preset arguments. */
interface Fills {
  message?: string;
  label?: string;
  arguments?: Readonly<Record<string, unknown>>;
}

/**
 * Store name and storage key of the chatbot (one singleton per page). `-v2`: the complete
 * messages of 2026-12-10; older stored conversations are dropped.
 */
const CHATBOT_STORE = 'dndev-ai-chatbot-v2';

/** Nothing on screen yet: the typing dots only. */
const NO_VIEW: ChatbotView = { messages: [], loading: true };

/** No conversation: « New », and a signed-in visitor's dropped at a sign-out or account change. */
const NO_CONVERSATION = {
  contextId: null,
  messages: [],
  flow: null,
  conversation: null,
  misses: 0,
  ratings: {},
} as const satisfies Partial<ChatbotState>;

/**
 * The headless chatbot store, one named singleton (`createDoNotDevStore`), the `useAuth`
 * pattern: React reads it through selectors, non-React hosts through `getState` / `subscribe`.
 * The host injects its services once with `configure` (the way `useAuthStore` receives
 * `setAuthService`). A guest's conversation is persisted once they acted (`acted`;
 * `dndev-ai-chatbot-v2`) and kept in step across the browser's tabs; a signed-in visitor's lives
 * on the server only (`ListRequest.resume`), nothing of it in the browser.
 *
 * @example
 * ```ts
 * useChatbotStore.getState().configure({
 *   transport: createCallableTransport(),
 *   language: () => i18n.language,
 *   context: () => ({ page: location.pathname }),
 *   browser: (name) => (name === 'openCart' ? () => cart.open() : undefined),
 * });
 * await useChatbotStore.getState().open();
 * ```
 */
export const useChatbotStore: ChatbotStore = createDoNotDevStore<
  ChatbotState & ChatbotActions
>({
  name: CHATBOT_STORE,
  lifecycle: false,
  createStore: (set, get) => {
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
     * single delivery tick.
     */
    const acknowledge = (result: { _meta?: { seq: number } }) => {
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
      ...(m.actions ? { actions: titled(m.actions, list) } : {}),
    });
    const say = (...added: ChatMessage[]) =>
      set((s) => ({ messages: [...s.messages, ...added] }));
    const fail = (error: ChatError, extra?: Partial<ChatMessage>) =>
      say(message({ actor: 'bot', error, ...extra }));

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
    /** The hand-over the bot offers from the limit on, when the last list holds it. */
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
      const messages: ChatMessage[] = [];
      const ratings: Record<string, ChatRating> = {};
      for (const turn of turns) {
        const built = (m: BotMessage): ChatMessage => ({ ...message(m, list), at: turn.at });
        if (turn.text !== null)
          messages.push(built({ actor: 'user', text: turn.text, seq: turn.seq }));
        const answers = storedAnswersOf(turn, list).map(built);
        messages.push(...answers);
        const rated = answers.findLast((m) => m.seq !== undefined);
        if (turn.rating && rated) ratings[rated.id] = turn.rating;
      }
      return { messages, ratings };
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
      if (!get().list) set({ status: FEATURE_STATUS.INITIALIZING });
      const resume = get().userId !== null && (ask.resume === true || !acted(get().messages));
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
              first.actions ? { ...first, actions: titled(first.actions, list) } : first,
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

    /** Asks the next missing step, or ends on the summary (write) or the call (read-only). */
    const advance = async (
      card: CapabilityCard,
      flow: ChatFlow,
      history: HistoryItem[]
    ) => {
      const writing = !card.annotations.readOnlyHint;
      const at = flow.steps.findIndex(
        (step) => !(step.field in flow.arguments)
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
            at: flow.steps.findIndex((s) => s.field === issue.path),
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
        set({ flow: { ...flow, steps, at, invalid: flow.invalid + 1 } });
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
      set({ flow: null });
      say(...answersOf(card.name, card, result).map((m) => message(m)));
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
        // press reuses it, even after a reload. A read-only call has nothing to resend: no flow
        // while it runs (nothing is asked meanwhile).
        set({ flow: key === null ? null : { ...flow, key } });
        const body: CapabilityCall = {
          contextId,
          language: deps().language(),
          arguments: defined(flow.arguments),
          ...(isConversation(card) ? { history } : {}),
          ...(flow.label !== undefined ? { label: flow.label } : {}),
        };
        try {
          const result = await deps().transport.call(
            card.name,
            body,
            key ?? undefined
          );
          acknowledge(result);
          await apply(card, { ...flow, key: null }, result, history);
        } catch (error) {
          const failed = errorOf(error);
          fail(failed, { capability: card.name });
          // a write stays on its summary for another press, with this press's key: the retry of the
          // same input is the same request (the server runs it at most once, and a failure releases
          // the key); a key the server holds for another input is dropped. A read-only call has
          // nothing to resend.
          set({
            flow:
              key === null
                ? null
                : { ...flow, key: failed === CHAT_ERROR.KEY_REUSED ? null : key },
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
      set({ conversation: isConversation(card) ? name : null });
      await advance(
        card,
        {
          capability: name,
          source: 'input',
          arguments: args,
          // required fields are asked; filled ones stay as steps for the pencil
          steps: stepsFromSchema(
            card.inputSchema,
            {},
            formatsOf(get().list)
          ).filter((step) => step.required || step.field in args),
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
      if (!flow || flow.at === 'summary') return;
      const card = cardOf(flow.capability);
      const step = flow.steps[flow.at];
      if (!card || !step) {
        fail(CHAT_ERROR.FORBIDDEN, { capability: flow.capability });
        set({ flow: null });
        return;
      }
      const check = checkAnswer(step, raw);
      if (!check.ok) {
        const steps = flow.steps.map((s) =>
          s === step ? { ...s, invalid: check.reason } : s
        );
        set({ flow: { ...flow, steps, invalid: flow.invalid + 1 } });
        miss();
        return;
      }
      const { invalid: _answered, ...cleared } = step;
      await advance(
        card,
        {
          ...flow,
          steps: flow.steps.map((s) => (s === step ? cleared : s)),
          arguments: { ...flow.arguments, [step.field]: check.value },
        },
        history
      );
    };

    /** [Envoyer]: a new key for this press, or the key of the press the network lost (a retry). */
    const submit = async (history: HistoryItem[]): Promise<void> => {
      const flow = get().flow;
      if (!flow || flow.at !== 'summary') return;
      const card = cardOf(flow.capability);
      if (!card) {
        fail(CHAT_ERROR.FORBIDDEN, { capability: flow.capability });
        set({ flow: null });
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
        else fail(errorOf(error));
        return;
      }
      acknowledge(result);
      if (result.limit === AI_ERROR.SESSION_CAP) capReached();
      if (result.outcome === 'capability') {
        await start(result.name, { message: text }, history, false, seqOf(result));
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
      conversation: null,
      misses: 0,
      ratings: {},
      closedAt: null,
      view: NO_VIEW,
      deps: null,

      configure: (configured) => set({ deps: configured }),

      open: async (hint) => {
        set({ closedAt: null });
        if (get().busy) return;
        // the hint opens the conversation as the bot's first message: no welcome after it
        if (hint !== undefined && get().messages.length === 0)
          say(
            message({
              actor: 'bot',
              text: hint.text,
              ...(hint.actions ? { actions: hint.actions } : {}),
              hint: true,
            })
          );
        await busyWhile(() => refresh(get().contextId));
      },

      close: () => set({ closedAt: now().toISOString() }),

      send: async (raw) => {
        const s = get();
        if (!idle() || !s.list) return;
        const asked = s.flow && s.flow.at !== 'summary' ? s.flow.steps[s.flow.at] : undefined;
        const text = raw.trim().slice(0, typedTextMax(asked, s.list.settings.textMax));
        if (!text) return;
        const history = historyOf(s);
        say(message({ actor: 'user', text }));
        // a step's answer is local (busy only when it ends on a call): the field keeps its focus
        if (s.flow) await answer(text, history);
        else if (s.conversation)
          await start(s.conversation, { message: text }, history, false);
        else await busyWhile(() => route(text, history));
      },

      choose: async (choice: ChatPress) => {
        if (!idle()) return;
        const history = historyOf(get());
        switch (choice.kind) {
          case 'action': {
            const { action } = choice;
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
                  ...(choice.from ? { pressed: choice.from } : {}),
                })
              );
            await start(action.name, fills, history, true);
            return;
          }
          case 'option': {
            const flow = get().flow;
            const step = flow && flow.at !== 'summary' ? flow.steps[flow.at] : undefined;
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
          case 'submit':
            await submit(history);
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
        set(NO_CONVERSATION);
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

      ratePast: (contextId, seq, value) => rateTurn(seq, value, contextId),

      setUser: async (userId) => {
        const previous = get().userId;
        if (userId === previous) return;
        // a sign-out (or another account) drops the account's conversation: a guest one starts
        // empty; a sign-in presents the guest's context, which the server adopts and continues
        // when they acted in it (else their latest conversation)
        set({ userId, reloading: true, ...(previous === null ? {} : NO_CONVERSATION) });
        try {
          await busyWhile(() =>
            refresh(get().contextId, userId === null ? {} : { resume: true })
          );
        } finally {
          set({ reloading: false });
        }
      },

      history: async () => {
        const contextId = get().contextId;
        if (!contextId) return [];
        const result = await deps().transport.call(HISTORY, {
          contextId,
          language: deps().language(),
          arguments: {},
        });
        // why: the server checked structuredContent against the history capability's outputSchema
        return result.resultType === 'complete' && 'structuredContent' in result
          ? (result.structuredContent as { conversations: readonly ChatPastConversation[] })
              .conversations
          : [];
      },
    };
  },
  persistOptions: {
    name: CHATBOT_STORE,
    syncAcrossTabs: true,
    // signed in: nothing of the conversation (the server's copy), so another tab's write never
    // touches this one's. A guest's once they acted (`acted`); before, the stored copy is no
    // conversation, so a reload or another tab reads a new welcome in its own language
    partialize: ({
      userId,
      contextId,
      messages,
      flow,
      conversation,
      misses,
      ratings,
    }): Partial<ChatbotState> =>
      userId !== null
        ? { userId }
        : acted(messages)
          ? { userId, contextId, messages, flow, conversation, misses, ratings }
          : { userId, ...NO_CONVERSATION },
  },
});

/** Wakes the view when the next held bot message is due. */
let paceTimer: ReturnType<typeof setTimeout> | undefined;

function sameView(a: ChatbotView, b: ChatbotView): boolean {
  return (
    a.loading === b.loading &&
    a.messages.length === b.messages.length &&
    a.messages.every((message, i) => message === b.messages[i])
  );
}

/**
 * Builds the view ({@link viewOf}) once the state settled after a change (one microtask: the
 * steps of one action, such as the visitor's message then `busy`, never show apart), and when a
 * held message is due.
 */
let exposing = false;
function exposeSoon(): void {
  if (exposing) return;
  exposing = true;
  queueMicrotask(() => {
    exposing = false;
    expose();
  });
}

function expose(): void {
  clearTimeout(paceTimer);
  const state = useChatbotStore.getState();
  const { view, due } = viewOf(state, Date.now());
  if (due !== undefined) paceTimer = setTimeout(expose, Math.max(0, due - Date.now()));
  if (!sameView(view, state.view)) useChatbotStore.setState({ view });
}

useChatbotStore.subscribe(exposeSoon);
// the restored conversation (persist hydrates before this subscription)
expose();
