// packages/features/ai/src/chatbot/store/types.ts

/**
 * @fileoverview Headless chatbot store: types
 * @description The state, actions and ports of the headless chatbot (`useChatbotStore`): what
 * the widget renders, what a non-React host drives, and what the host injects (`configure`): the
 * server through a transport, the browser handlers, the language and page. No logic the
 * server owns lives behind these types: the store never evaluates a `When`, never decides a
 * permission, and runs a browser action only on the visitor's press. What the visitor sees is
 * `view`: complete messages and one `loading` (owner rule 2026-12-10).
 * Design: docs/plans/2026-12-09-ai-capabilities-v2.html (sections 2, 4, 5, 8).
 *
 * @version 0.2.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import type { StoreApi, UseBoundStore } from 'zustand';

import type {
  AIUploadTarget,
  Action,
  CapabilityCall,
  CapabilityResult,
  ChatAnswerReason,
  ChatDictation,
  ChatHistoryView,
  ChatPress,
  ChatMessage,
  ChatRating,
  ChatStepView,
  ChatbotAPI,
  FeatureStatus,
  HistoryItem,
  ListRequest,
  ListResult,
  RouteRequest,
  RouteResult,
} from '@donotdev/core';

/**
 * Name of the framework's hand-over capability (`builtins.contact`). The store offers it after
 * `invalidAnswerLimit` invalid answers and router misses (section 4) and after a server failure,
 * when the last `list` holds it.
 */
export const CHAT_CONTACT = 'contact';

/** Result of {@link ChatStepView} answer checks. */
export type ChatAnswerCheck =
  { ok: true; value: unknown } | { ok: false; reason: ChatAnswerReason };

/**
 * The capability being filled. `steps` are its required and filled fields, then every field of
 * the server's `input_required` requests; the flow asks those not yet in `arguments`. `at` is the
 * open step, the summary before a write, or the form (every step at once, `CapabilityCard.form`);
 * a read-only call runs with no flow (nothing is asked).
 * `key` is the idempotency key of the [Envoyer] press, kept until the server answers: a press
 * after a failure reuses it; editing an answer (its step reopened, edited in place or on the form)
 * drops it.
 */
export interface ChatFlow {
  capability: string;
  source: 'input' | 'input_required';
  arguments: Record<string, unknown>;
  steps: readonly ChatStepView[];
  at: number | 'summary' | 'form';
  invalid: number;
  key: string | null;
  /** The pressed button's title that started it (`CapabilityCall.label`: the turn's words). */
  label?: string;  /**
   * Its files' upload state (`upload_required`, MCP files extension): sent with each later call of
   * the flow, so its files go up once; dropped when a files step is answered again.
   */
  requestState?: string;
}

/** A request as [Réessayer] sends it again: a read-only call's flow or a typed message. */
export type UnansweredRequest = { history: HistoryItem[] } & ({ flow: ChatFlow } | { text: string });

/**
 * The request without an answer, for [Réessayer]: the read-only call (its flow) or the typed
 * message, with the history it was sent with. Kept from its sending, under the visitor's message
 * (`messageId`), then under its error message if the server failed or never answered. On offer while that
 * message is the last one and nothing runs: after a failure, or a page closed before the answer.
 */
export type ChatFailedRequest = UnansweredRequest & { messageId: string };

/**
 * What the visitor sees (`useChatbot`'s `messages`, `loading` and `canType`), built by the store
 * in one place from the rest of the state: the transcript at its human pace, then the live turn,
 * and whether typing is open as shown.
 */
export type ChatbotView = Pick<ChatbotAPI, 'messages' | 'loading' | 'canType'>;

/**
 * The store's state. `list` is the server's last answer to "what may this caller use now";
 * `conversation` is the conversation capability that receives every typed message until
 * [Annuler], with the arguments it started with (an entity verb's `table`); `misses` counts router misses and invalid answers together; `ratings` are the
 * visitor's ratings by message id, kept once the `rate` capability recorded them; `view` is what
 * the visitor sees; `deps` are the host's services (`configure`). Persisted (the page's bot, a
 * guest who acted): `userId`, `contextId`, `messages`, `flow`, `failed`,
 * `conversation`, `misses`, `ratings`; the rest lives as long as the page.
 */
export interface ChatbotState {
  /** `initializing` until the first `list` answers, `error` until a read answers after a failed one. */
  status: FeatureStatus;
  /** A request runs (a call, a route, a rating, the list). */
  busy: boolean;
  /** The list reloads after a user change (`setUser`), never the page's first one: the launcher waits. */
  reloading: boolean;
  /**
   * The conversation reached its typed-message cap (the server's `session-cap-reached`, from
   * `list`, `route`'s result or its 429): typing is closed for it until a new conversation.
   */
  limitReached: boolean;
  userId: string | null;
  contextId: string | null;
  list: ListResult | null;
  messages: readonly ChatMessage[];
  flow: ChatFlow | null;
  failed: ChatFailedRequest | null;
  conversation: { name: string; arguments?: Readonly<Record<string, unknown>> } | null;
  misses: number;
  ratings: Readonly<Record<string, ChatRating>>;
  /** ISO instant the window was last closed (`close`), null while open or before a first close. */
  closedAt: string | null;
  /** The window was opened once (`open`): its panel mounts once the first list answered, for good. */
  opened: boolean;
  /** The host's teaser is on screen (once per browser session; `open` takes it away). */
  teaserShown: boolean;
  /** What History shows (`ChatbotAPI.historyView`), null: the current conversation. */
  historyView: ChatHistoryView | null;
  /** The last message seen at the log's bottom (`ChatbotAPI.seen`). */
  seen: string | null;
  /** Answered messages whose buttons are back (`ChatbotAPI.reopened`). */
  reopened: readonly string[];
  /** Dictation's state and the device's support by language (`ChatbotAPI.dictation`). */
  dictation: ChatDictation;
  view: ChatbotView;
  deps: ChatbotStoreDeps | null;
}

/** The launcher's hint as the visitor saw it: its text (translated) and its buttons, if any. */
export interface ChatHint {
  text: string;
  actions?: readonly Action[];
}

/**
 * What the visitor (or the host) does. While busy (a call, a route, a rating or the list runs)
 * every action is ignored, ratings included, but `configure`, `setUser`, `close`, History's
 * `openHistory`, `showPast` and `closeHistory`, and the view's own `see`, `reopen`,
 * `setDictation` and `showTeaser`.
 */
export interface ChatbotActions {
  /** Injects the host's services, once at startup (like `useAuthStore`'s `setAuthService`). */
  configure(deps: ChatbotStoreDeps): void;
  /**
   * The window opened. The first time, what `setUser` read in the background shows at once
   * (read now when it failed); reopened, it reads what this caller may use now. `hint`: the
   * launcher's hint the visitor saw, with its buttons; in a conversation the visitor has not
   * acted in it is the opening, in the welcome's place.
   */
  open(hint?: ChatHint): Promise<void>;
  /** The window closed: bot messages from now on count as unread. */
  close(): void;
  send(text: string): Promise<void>;
  choose(choice: ChatPress): Promise<void>;
  /** A summary line's pencil: reopens its step, or (`text`) takes its new answer in place. */
  edit(field: string, text?: string): Promise<void>;
  cancel(): void;
  restart(): Promise<void>;
  rate(messageId: string, value: ChatRating | null): Promise<void>;
  /**
   * The visitor's account (null: a guest), once the session is known and on every change: reads
   * their list. The page's first call is the background read the window opens on.
   */
  setUser(userId: string | null): Promise<void>;
  /** Reads the list again (`ChatbotAPI.retry`; a reopening reads it the same way). */
  retry(): Promise<void>;
  /**
   * History's list: the visitor's past conversations through the `history` capability, the
   * current one left out, the latest `HISTORY_ROWS_MAX`. A read answered after the visitor moved
   * on is dropped.
   */
  openHistory(): Promise<void>;
  /** One conversation of History's list, read-only. */
  showPast(contextId: string): void;
  /** Back to the current conversation. */
  closeHistory(): void;
  /** Rates an answer of the past conversation shown (`rate` in its context); shown once recorded. */
  ratePast(seq: number, value: ChatRating | null): Promise<void>;
  see(messageId: string): void;
  reopen(messageId: string): void;
  setDictation(status: ChatDictation['status'], support?: ChatDictation['support']): void;
  /** The host's teaser shows (`true`) or goes (`false`: dismissed). */
  showTeaser(shown: boolean): void;
}

/** The bound singleton store: React reads it through selectors, other hosts `getState` / `subscribe`. */
export type ChatbotStore = UseBoundStore<
  StoreApi<ChatbotState & ChatbotActions>
>;

/**
 * The server, as the store reaches it: `ai/list`, `ai/route`, `ai/<capability>` (writes pass
 * an `idempotencyKey`; the callable provider sends it as the `Idempotency-Key` header, or in
 * the body where it cannot send headers). Rejects with the callable provider's `DoNotDevError`
 * (`details.serverCode`: the server's `AI_ERROR` code; absent when no server answered).
 */
export interface ChatbotTransport {
  list(request: ListRequest): Promise<ListResult>;
  route(request: RouteRequest): Promise<RouteResult>;
  call(
    name: string,
    body: CapabilityCall,
    idempotencyKey?: string
  ): Promise<CapabilityResult>;
  /**
   * Sends one picked file to the target an `upload_required` answer named (MCP files extension:
   * its URL, method PUT, its headers, no credentials). Resolves once the storage accepted it;
   * rejects with a `DoNotDevError` (no `serverCode`: the store's network error) otherwise.
   */
  upload(target: AIUploadTarget, file: File): Promise<void>;
}

/** Runs a browser capability (open the cart, the hand-over mail...): only on the visitor's press. */
export type BrowserHandler = (args: Readonly<Record<string, unknown>>) => void;

/** What the host injects with `configure`. */
export interface ChatbotStoreDeps {
  transport: ChatbotTransport;
  /** The visitor's language, read on every request. */
  language: () => string;
  /** The page and app version, read when a capability fills them (`page`, `appVersion`). */
  context: () => { page: string; appVersion?: string };
  /** A browser capability's handler by capability name, read on the visitor's press. */
  browser: (name: string) => BrowserHandler | undefined;
  /** Ids and idempotency keys (UUIDv4); injected by tests. */
  uuid?: () => string;
  now?: () => Date;
}
