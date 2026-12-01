// packages/features/ai/src/chatbot/types.ts

/**
 * @fileoverview Chatbot engine types
 * @description Types of the headless chatbot engine: configuration, registries
 * (resolvers, actions, router), observable state and the engine interface.
 * The tree, node, output and turn-record contract lives in `@donotdev/core`.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatAnswers,
  ChatChannel,
  ChatCost,
  ChatCsatScore,
  ChatFacts,
  ChatFactValue,
  ChatLevel,
  ChatMessage,
  ChatOutput,
  ChatTenant,
  ChatText,
  ChatTurnRecord,
} from '@donotdev/core';

/** Input handed to a resolver (algorithm, database lookup or model call). */
export interface ChatResolverInput {
  /** Id of the resolve node being run. */
  nodeId: string;
  /** App facts plus the `channel` fact. */
  facts: ChatFacts;
  /** Answers collected so far, by ask node id. */
  answers: Readonly<Record<string, ChatAnswers>>;
  conversationId: string;
  tenant: ChatTenant;
  channel: ChatChannel;
  /** Aborted when the conversation is restarted. Pass it to fetches and model calls. */
  signal: AbortSignal;
}

/** What a resolver returns. */
export interface ChatResolverResult {
  /** Replaces the pending message. */
  outputs: readonly ChatOutput[];
  /** Next node; defaults to the resolve node's `next`. */
  next?: string;
  /** Model cost of this call, recorded on the turn. */
  cost?: ChatCost;
  /** Overrides the node level in the turn record (e.g. a cache hit answers at `L1`). */
  level?: ChatLevel;
}

/** Resolver: named in the tree by a resolve node, registered in `ChatEngineConfig.resolvers`. */
export type ChatResolver = (
  input: ChatResolverInput
) => Promise<ChatResolverResult>;

/** Context handed to an action handler. */
export interface ChatActionContext {
  nodeId: string;
  /** App facts plus the `channel` fact. */
  facts: ChatFacts;
  conversationId: string;
  channel: ChatChannel;
}

/** Action handler: named in the tree by an action node, registered in `ChatEngineConfig.actions`. */
export type ChatActionHandler = (
  payload: Readonly<Record<string, ChatFactValue>> | undefined,
  ctx: ChatActionContext
) => void | Promise<void>;

/** A destination typed text can be routed to. */
export interface ChatRouterCandidate {
  /** `choice:<menuNodeId>:<choiceId>` or `intent:<intentId>`. */
  id: string;
  /** What the destination means (choice intent or label, intent text). */
  intent: ChatText;
  /** Node run when this candidate wins. */
  next: string;
}

/** Input handed to the router. */
export interface ChatRouterInput {
  /** Trimmed text typed by the visitor. */
  text: string;
  candidates: readonly ChatRouterCandidate[];
  facts: ChatFacts;
  conversationId: string;
  tenant: ChatTenant;
  signal: AbortSignal;
}

/** What the router returns. */
export interface ChatRouterResult {
  /** A candidate id, or `null` when nothing matches (the tree's fallback runs). */
  target: string | null;
  /** Model cost of the routing call, recorded on the user turn. */
  cost?: ChatCost;
}

/** Router: maps typed text to one candidate (embedding match, small model, keywords). */
export type ChatRouter = (input: ChatRouterInput) => Promise<ChatRouterResult>;

/** One message of the transcript (moved to `@donotdev/core`, re-exported for engine code). */
export type { ChatMessage } from '@donotdev/core';

/** Observable engine state. Same object reference until something changes. */
export interface ChatEngineState {
  /** `idle` before `start()`, `running` while nodes execute, `waiting` for input, `ended` when done. */
  status: 'idle' | 'running' | 'waiting' | 'ended';
  messages: readonly ChatMessage[];
  currentNodeId: string | null;
  /** Answers collected so far, by ask node id. */
  answers: Readonly<Record<string, ChatAnswers>>;
  /** True when `type()` is accepted right now. */
  canType: boolean;
  /** True when typing is allowed by the tree but `freeText.maxMessages` is used up. */
  typingLimitReached: boolean;
  /**
   * True when the conversation reached an end: `ended`, or waiting after a node that has no
   * continuation (a message or action without `next`). Renderers offer the CSAT survey then.
   */
  atEnd: boolean;
  /** The visitor's conversation rating (`rateConversation`), `null` until rated. */
  csat: ChatCsatScore | null;
  /** The comment left with the rating (`rateConversation`), `null` when none. */
  csatComment: string | null;
  /**
   * Where the end rating stands: `none` (not offered), `offered` (the question is posted, not
   * answered), `comment` (a poor score was given: the next typed message is its comment, or
   * `skipCsatComment`), `done` (thanked).
   */
  csatStage: ChatCsatStage;
  conversationId: string;
}

/** Stage of the end rating (see {@link ChatEngineState.csatStage}). */
export type ChatCsatStage = 'none' | 'offered' | 'comment' | 'done';

/** Current {@link ChatEngineSnapshot} format version. */
export const CHAT_SNAPSHOT_VERSION = 2;

/** A settled conversation, as plain JSON (see {@link ChatEngine.snapshot}). */
export interface ChatEngineSnapshot {
  version: typeof CHAT_SNAPSHOT_VERSION;
  tenantId: string;
  /** Fingerprint of the tenant tree the conversation ran on: any tree change voids the snapshot. */
  treeFingerprint: string;
  conversationId: string;
  /** Last turn seq: turns emitted after a restore continue from here. */
  seq: number;
  status: 'waiting' | 'ended';
  messages: readonly ChatMessage[];
  currentNodeId: string | null;
  answers: Readonly<Record<string, ChatAnswers>>;
  /** Nodes already run (`visited:` facts). */
  visited: readonly string[];
  /** Typed messages so far (counts against `freeText.maxMessages`). */
  typed: number;
  csat: ChatCsatScore | null;
  /** The comment left with the rating; absent when none. */
  csatComment?: string;
  csatStage: ChatCsatStage;
}

/** Engine configuration. */
export interface ChatEngineConfig {
  tenant: ChatTenant;
  /** Facts about the visitor and page. Replace later with `setFacts`. */
  facts: ChatFacts;
  channel: ChatChannel;
  /** Defaults to a new id per conversation. */
  conversationId?: string;
  resolvers?: Readonly<Record<string, ChatResolver>>;
  actions?: Readonly<Record<string, ChatActionHandler>>;
  /** Required for typed text (`tree.freeText`); absent: buttons only. */
  router?: ChatRouter;
  /**
   * Called once per turn (user and bot) for storage and metrics. A returned promise resolves
   * when the turn is saved: the visitor message it records is then marked `saved` (a tick);
   * returning nothing marks it saved at once. A rejection leaves it unsaved (the sink reports it).
   */
  onTurn?: (turn: ChatTurnRecord) => void | Promise<void>;
  /**
   * Offer the end rating (a bot message with three scores, once per conversation) when the
   * conversation reaches an end, and before a hand-over action runs. Default false (the web
   * widget turns it on with its `csat` prop).
   */
  csat?: boolean;
  /**
   * Actions that hand the visitor over (login, sign-up, contact: `ChatContractAction.handoff`):
   * the end rating is posted before such an action runs, so the visitor finds it on return.
   */
  handoffActions?: readonly string[];
  /**
   * The hand-over to a person a jump to a missing node offers (`ChatContractAction.handoff`):
   * the action's name and the reply button's title. A jump to a node the tree does not have
   * never crashes: it is reported once (`handleError`: bot, node id, where the jump came from),
   * then the tree's typed-text fallback node runs when it exists (once per run); else the bot
   * says it cannot go further here (`ai:chatbot.recovery.text`) with one reply button to this
   * action; without it, the message alone ends the conversation (restart stays available).
   * The published bot passes its contract's first `handoff` action.
   */
  contactAction?: { action: string; label: ChatText };
  now?: () => Date;
  /** Defaults to `crypto.randomUUID()`. */
  createId?: () => string;
  /** Max nodes per run before the loop guard throws. Default 50. */
  maxSteps?: number;
}

/** The headless chatbot engine. */
export interface ChatEngine {
  /**
   * Runs node `at` (an entry point the visitor already chose, e.g. the topic a teaser offered),
   * or else the first root whose condition holds. Only valid when `idle`. An `at` the tree does
   * not have takes the recovery exit (see `ChatEngineConfig.contactAction`), like every jump to a
   * missing node.
   */
  start(at?: string): Promise<void>;
  /** Presses a visible choice of the current menu. Throws when not waiting on a menu. */
  choose(choiceId: string): Promise<void>;
  /** Submits the current ask node. Throws on invalid answers. */
  submit(answers: ChatAnswers): Promise<void>;
  /** Routes typed text. Throws when `canType` is false or the text is too long. */
  type(text: string): Promise<void>;
  /**
   * Rates the whole conversation (CSAT, 1 worst … 3 best), once, with an optional comment. The
   * score posts the visitor's pick (a message) and emits a user turn on the current node with
   * `input.csat = { score }`; then a poor score (up to `CHAT_CSAT_POOR_MAX`) posts the bot's
   * "what went wrong?" follow-up (`csatStage` `comment`), a good one a thanks (`done`). While
   * `csatStage` is `comment`, a call with the same score and a comment posts the comment, emits
   * `input.csat = { score, comment }` and thanks. A score and a comment in one call do both.
   * The thanks says "Thanks for your feedback." after a comment, "Thanks!" after a score alone.
   * The comment is trimmed; blank counts as none. Never blocks the conversation.
   * Throws before `start()`, on a score outside `CHAT_CSAT_SCORES`, on a comment longer than
   * `CHAT_CSAT_COMMENT_MAX_LENGTH`, on a second score, or on a comment when none is asked.
   */
  rateConversation(score: ChatCsatScore, comment?: string): void;
  /** Skips the comment asked after a poor rating: posts the thanks. Throws when none is asked. */
  skipCsatComment(): void;
  /**
   * A serialisable copy of the conversation for {@link ChatEngine.restore} (e.g. kept in
   * `sessionStorage` across page loads). `null` while `idle` or `running` (only a settled
   * conversation is saved).
   */
  snapshot(): ChatEngineSnapshot | null;
  /**
   * Resumes a conversation from {@link ChatEngine.snapshot}: same conversation id, transcript,
   * answers, visited nodes and turn numbering; no node runs and no turn is emitted. Only valid
   * when `idle`. Throws on another tenant, a changed tree, an unknown current node or another
   * snapshot version.
   */
  restore(snapshot: ChatEngineSnapshot): void;
  /** Aborts anything running, starts a new conversation. */
  restart(): Promise<void>;
  /** Replaces the app facts. Guards of later nodes and `canType` use the new facts. */
  setFacts(facts: ChatFacts): void;
  getState(): ChatEngineState;
  /** `useSyncExternalStore`-compatible. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}
