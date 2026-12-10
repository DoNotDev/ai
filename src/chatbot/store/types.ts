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
  Action,
  CapabilityCall,
  CapabilityResult,
  ChatAnswerReason,
  ChatPress,
  ChatMessage,
  ChatPastConversation,
  ChatRating,
  ChatStepView,
  ChatbotAPI,
  FeatureStatus,
  ListRequest,
  ListResult,
  RouteRequest,
  RouteResult,
} from '@donotdev/core';

/**
 * Name of the framework's hand-over capability (`builtins.contact`). The store offers it after
 * `invalidAnswerLimit` invalid answers and router misses (section 4), when the last `list` holds it.
 */
export const CHAT_CONTACT = 'contact';

/** Result of {@link ChatStepView} answer checks. */
export type ChatAnswerCheck =
  { ok: true; value: unknown } | { ok: false; reason: ChatAnswerReason };

/**
 * The capability being filled. `steps` are its required and filled fields, then every field of
 * the server's `input_required` requests; the flow asks those not yet in `arguments`. `at` is the
 * open step or the summary before a write; a read-only call runs with no flow (nothing is asked).
 * `key` is the idempotency key of the [Envoyer] press, kept until the server answers: a press
 * after a failure reuses it; editing an answer (its step reopened, or edited in place) drops it.
 */
export interface ChatFlow {
  capability: string;
  source: 'input' | 'input_required';
  arguments: Record<string, unknown>;
  steps: readonly ChatStepView[];
  at: number | 'summary';
  invalid: number;
  key: string | null;
  /** The pressed button's title that started it (`CapabilityCall.label`: the turn's words). */
  label?: string;
}

/**
 * What the visitor sees (`useChatbot`'s `messages` and `loading`), built by the store in one
 * place from the rest of the state: the transcript at its human pace, then the live turn.
 */
export type ChatbotView = Pick<ChatbotAPI, 'messages' | 'loading'>;

/**
 * The store's state. `list` is the server's last answer to "what may this caller use now";
 * `conversation` names the conversation capability that receives every typed message until
 * [Annuler]; `misses` counts router misses and invalid answers together; `ratings` are the
 * visitor's ratings by message id, kept once the `rate` capability recorded them; `view` is what
 * the visitor sees; `deps` are the host's services (`configure`). `view` and `deps` are never
 * persisted.
 */
export interface ChatbotState {
  /** `initializing` until the first `list` answers (`FEATURE_STATUS`). */
  status: FeatureStatus;
  /** A request runs (a call, a route, a rating, the list). */
  busy: boolean;
  /** The list reloads after a user change (`setUser`): the launcher waits. */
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
  conversation: string | null;
  misses: number;
  ratings: Readonly<Record<string, ChatRating>>;
  /** ISO instant the window was last closed (`close`), null while open or before a first close. */
  closedAt: string | null;
  view: ChatbotView;
  deps: ChatbotStoreDeps | null;
}

/** The launcher's hint as the visitor saw it: its text (translated) and its buttons, if any. */
export interface ChatHint {
  text: string;
  actions?: readonly Action[];
}

/**
 * What the visitor (or the host) does. Every action but `configure`, `setUser`, `close` and
 * `history` is ignored while busy (a call, a route, a rating or the list runs), ratings included.
 */
export interface ChatbotActions {
  /** Injects the host's services, once at startup (like `useAuthStore`'s `setAuthService`). */
  configure(deps: ChatbotStoreDeps): void;
  /**
   * The window opened: reads what this caller may use now (and the welcome, on an empty
   * conversation). `hint`: the launcher's hint the visitor saw, with its buttons; on an empty
   * conversation it is the opening: said first, with no welcome after it.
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
  setUser(userId: string | null): Promise<void>;
  /** The visitor's past conversations, read through the `history` capability (never stored here). */
  history(): Promise<readonly ChatPastConversation[]>;
  /** Rates an answer of a past conversation (`rate` in that context); `null` clears it. True once recorded. */
  ratePast(contextId: string, seq: number, value: ChatRating | null): Promise<boolean>;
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
