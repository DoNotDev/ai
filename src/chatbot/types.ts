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
  ChatFaqMatch,
  ChatFacts,
  ChatFactValue,
  ChatLevel,
  ChatMessage,
  ChatOutput,
  ChatRating,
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
  /** Typed answers collected so far, by step id (`prompt`, `propose`). */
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
  /**
   * `step:<nodeId>` (the waiting `prompt` or `propose` step itself) or `intent:<intentId>` (a
   * tree intent, or a framework-reserved one: `CHAT_RESERVED_INTENTS`). Never a button: a button
   * is only pressed.
   */
  id: string;
  /**
   * What the destination means (the intent's text, a step's `intent`, a reserved intent's
   * `ai:chatbot.intents.<id>`).
   */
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
  /**
   * The outcome: a candidate id, `CHAT_ROUTE.OUT_OF_SCOPE` (a real question nothing covers),
   * `CHAT_ROUTE.UNCLEAR` (a message that cannot be understood), `CHAT_ROUTE.ABUSE`, or
   * `CHAT_ROUTE.BLOCKED` (the caller is blocked after repeated abuse or unclear messages).
   * Anything else (an id that is no candidate) is handled as `OUT_OF_SCOPE`.
   */
  target: string;
  /**
   * The router's confidence (0-1) in its answer, `null` for `BLOCKED` (a server decision) or a
   * router that has none; recorded with `target` on the user turn (`input.route`, `ChatRouting`).
   */
  confidence: number | null;
  /** Model cost of the routing call, recorded on the user turn. */
  cost?: ChatCost;
}

/** Router: maps typed text to one candidate (embedding match, small model, keywords). */
export type ChatRouter = (input: ChatRouterInput) => Promise<ChatRouterResult>;

/** Input handed to the proposer by a `propose` step. */
export interface ChatProposerInput {
  /** The step's contract source. */
  source: string;
  /** The first description given at the step in this conversation, then the latest message when it is another one. */
  texts: readonly string[];
  /** Fit level an item must reach (0-4). */
  cut: number;
  /** Most items. */
  max: number;
  signal: AbortSignal;
}

/** What the proposer returns: the cards to show, best first. */
export interface ChatProposerResult {
  /** Card kind of the items (the source's `card`). */
  card: string;
  /** Card data of the kept items, best first (empty: nothing reached the cut). */
  items: readonly Readonly<Record<string, unknown>>[];
  /** The best group: its label (`{{group}}`), card kind and data; null when none. */
  group: { label: string; card: string; item: Readonly<Record<string, unknown>> } | null;
  cost?: ChatCost;
}

/** Scores a source's items against the visitor's description (the published bot: `chatbot-propose`). */
export type ChatProposer = (input: ChatProposerInput) => Promise<ChatProposerResult>;

/**
 * Input handed to the generator by a `generate` step: the step's id only (the published bot's
 * function reads the step itself from the release the caller may read).
 */
export interface ChatGeneratorInput {
  /** The `generate` step. */
  nodeId: string;
  /** The visitor's typed message the step answers. */
  text: string;
  signal: AbortSignal;
}

/** What the generator returns: the reply, whether its check refused it, the cost. */
export interface ChatGeneratorResult {
  text: string;
  /** Refused by the check: never shown, kept on the turn (`input.refused`). */
  refused: boolean;
  cost?: ChatCost;
}

/** Writes a `generate` step's reply (the published bot: `chatbot-generate`). */
export type ChatGenerator = (input: ChatGeneratorInput) => Promise<ChatGeneratorResult>;

/** Input of the knowledge answer (the reserved `faq` intent): the visitor's typed message. */
export interface ChatFaqInput {
  text: string;
  signal: AbortSignal;
}

/**
 * The knowledge answer: the entry matching the message (null: none at
 * `CHAT_ROUTE.MIN_CONFIDENCE`), the matcher's confidence, the cost.
 */
export interface ChatFaqAnswer {
  match: ChatFaqMatch | null;
  confidence: number | null;
  cost?: ChatCost;
}

/** Matches typed questions against the bot's knowledge base (the published bot: `chatbot-faq`). */
export type ChatFaq = (input: ChatFaqInput) => Promise<ChatFaqAnswer>;

/** One message of the transcript (moved to `@donotdev/core`, re-exported for engine code). */
export type { ChatMessage } from '@donotdev/core';

/** Observable engine state. Same object reference until something changes. */
export interface ChatEngineState {
  /**
   * `idle` before `start()`, `running` while nodes execute, `waiting` for input. A conversation
   * never ends (owner 2026-12-04): a finished branch waits, its menus stay tappable and typing
   * stays open where the tree allows it.
   */
  status: 'idle' | 'running' | 'waiting';
  messages: readonly ChatMessage[];
  currentNodeId: string | null;
  /** Typed answers collected so far, by step id (`prompt`, `propose`). */
  answers: Readonly<Record<string, ChatAnswers>>;
  /**
   * True when `type()` is accepted right now: a waiting `prompt` or `propose` step, or
   * `freeText` allows it and its cap is not reached; never once the visitor is blocked
   * (`CHAT_ROUTE.BLOCKED`) in this conversation.
   */
  canType: boolean;
  /** True when typing is allowed by the tree but `freeText.maxMessages` is used up. */
  typingLimitReached: boolean;
  /**
   * The visitor's 👍 / 👎 by answer: bot message id → rating (unrated answers absent). Renderers show the pair on every answer (`isChatAnswer`).
   */
  ratings: Readonly<Record<string, ChatRating>>;
  /**
   * Replies of the menus in the transcript that cannot be picked now, by menu node id: the
   * choices whose `when` is false on the current facts (renderers show them disabled; `choose`
   * refuses them), and (a resumed conversation's menu) those whose node or reply is gone from the
   * tree. Menus with none are absent.
   */
  disabledChoices: Readonly<Record<string, readonly string[]>>;
  conversationId: string;
}

/** Current {@link ChatEngineSnapshot} format version. */
export const CHAT_SNAPSHOT_VERSION = 3;

/**
 * A conversation to continue, as plain JSON: what {@link ChatEngine.resume} takes (rebuilt from
 * stored turns by `chatConversationFromTurns`) and what a snapshot carries.
 */
export interface ChatConversationState {
  conversationId: string;
  /** Last turn seq: turns emitted after a resume continue from here. */
  seq: number;
  messages: readonly ChatMessage[];
  /** The step the conversation is at (a menu, a waiting prompt or propose step), or none. */
  currentNodeId: string | null;
  answers: Readonly<Record<string, ChatAnswers>>;
  /** Nodes already run (`visited:` facts). */
  visited: readonly string[];
  /** Typed messages so far (counts against `freeText.maxMessages`). */
  typed: number;
  /** The visitor's answer ratings: rated bot message id → rating. */
  ratings: Readonly<Record<string, ChatRating>>;
}

/** A settled conversation, as plain JSON (see {@link ChatEngine.snapshot}). */
export interface ChatEngineSnapshot extends ChatConversationState {
  version: typeof CHAT_SNAPSHOT_VERSION;
  tenantId: string;
  /** Fingerprint of the tenant tree the conversation ran on: any tree change voids the snapshot. */
  treeFingerprint: string;
  status: 'waiting';
}

/** Options of {@link ChatEngine.resume}. */
export interface ChatResumeOptions {
  /**
   * Run the visitor's welcome step below the resumed transcript (their level's, `ChatTree.welcome`):
   * the conversation continues on a new release (a sign-in), which greets the visitor.
   */
  welcome?: boolean;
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
  /**
   * Required for typed text: `tree.freeText`, and every `prompt` and `propose` step (each
   * message typed there is routed: one outcome); absent: buttons only.
   */
  router?: ChatRouter;
  /** Proposals of the `propose` steps (required when the tree has one). */
  propose?: ChatProposer;
  /** Replies of the `generate` steps (required when the tree has one). */
  generate?: ChatGenerator;
  /** Knowledge answers of the reserved `faq` intent (required when the tree has `knowledge`). */
  faq?: ChatFaq;
  /**
   * Called once per turn (user and bot) for storage and metrics. A returned promise resolves
   * when the turn is saved: the visitor message it records is then marked `saved` (a tick);
   * returning nothing marks it saved at once. A rejection leaves it unsaved (the sink reports it).
   */
  onTurn?: (turn: ChatTurnRecord) => void | Promise<void>;
  /**
   * The hand-over to a person (`ChatContractAction.handoff`): the action the engine's one
   * hand-over step runs (`CHAT_CONTACT_NODE`, `@contact`), on a press of a hand-over button
   * (titled `replies.contactButton`): a tree reply leading to `@contact`, or the one the engine's
   * own steps show (`CHAT_RECOVERY_NODES`): a typed message out of scope or unclear, and the
   * reserved `contact` intent (`@contact`'s offer: `replies.contact` and the button). Without a
   * tree `fallback`, a blocked visitor, a failed step without `onError` and a jump to a node the
   * tree does not have (reported once through `handleError`) end on that offer too. Without it,
   * those steps say their lines alone (a missing node: « I can't go further here »). The
   * published bot passes its contract's first `handoff` action.
   */
  contactAction?: string;
  /**
   * Button title of each action (by name) for its offer (`@action:<nodeId>`), when the step has
   * no `label` of its own. The published bot passes its contract's action labels.
   */
  actionLabels?: Readonly<Record<string, ChatText>>;
  now?: () => Date;
  /**
   * Random source of the wording picks (`ChatText.alt`): a number in [0, 1). Default
   * `Math.random`; tests pass a fixed sequence.
   */
  random?: () => number;
  /** Defaults to `crypto.randomUUID()`. */
  createId?: () => string;
  /** Max nodes per run before the loop guard throws. Default 50. */
  maxSteps?: number;
}

/** The headless chatbot engine. */
export interface ChatEngine {
  /**
   * Runs node `at` (an entry point the visitor already chose, e.g. the topic a teaser offered),
   * or else the visitor's welcome step (their level's, else the nearest lower level's). Only valid when `idle`. An `at` the tree does
   * not have takes the recovery exit (see `ChatEngineConfig.contactAction`), like every jump to a
   * missing node.
   */
  start(at?: string): Promise<void>;
  /**
   * Presses a reply of a menu. `nodeId`: the menu node the reply belongs to (default: the menu
   * the engine waits on; throws when it waits on none). Every menu of the transcript stays
   * tappable: a reply of an earlier menu runs its branch at the bottom of the conversation
   * (history is never rewritten). Records a visitor message without a bubble (`choiceId` set:
   * renderers mark the reply picked) and a user turn on the menu node (`input.choiceId`).
   * Throws while idle or running, on a menu the transcript never showed, on a reply it never
   * showed, and on a reply whose `when` is false now (`state.disabledChoices`).
   * `messageId` (optional): the menu message the reply was pressed on, recorded on the pick
   * (`ChatMessage.menuMessageId`) so a menu shown twice marks the right copy; throws when that
   * message never showed the reply. Absent: the latest message that showed it.
   */
  choose(choiceId: string, nodeId?: string, messageId?: string): Promise<void>;
  /**
   * Sends typed text: the router gives it one outcome. On topic for the waiting `prompt` /
   * `propose` step (its own candidate, or a candidate leading back to it) runs the step's action
   * (the prompt's answer, the propose search); another candidate (a shown button, a tree intent,
   * a reserved intent: `greeting` runs the welcome step again, `contact` the hand-over) runs its
   * `next`; the engine's replies (`CHAT_STAYING_NODES`: out of scope with the hand-over button,
   * unclear, goodbye, thanks, isAI and joke with the tree's `scope`, abuse) are said with the
   * visitor staying where they are; blocked says so (`BLOCKED`) and closes typing for the rest of
   * the conversation. Throws
   * when `canType` is false, without the router, when the text is over `CHAT_ROUTE.TEXT_MAX`
   * characters, and when the router fails (the status is back to `waiting`).
   */
  type(text: string): Promise<void>;
  /**
   * Rates an answer (`isChatAnswer`: any bot message the visitor sees), in any
   * status: `'up'` 👍, `'down'` 👎, `null` clears the rating. `messageId`: any answer of the
   * transcript (default: the latest answer). A new rating of
   * the same answer replaces the previous one; the same value again changes nothing. Emits a user
   * turn on the rated message's node: `input.rating`, `input.ratedSeq` (the rated bot turn's
   * `seq`); level `L0`, no
   * outputs, no visitor message. Throws when there is no answer yet, on a message that is not an
   * answer, or on another value.
   */
  rate(value: ChatRating | null, messageId?: string): void;
  /**
   * Rates an answer of another conversation, shown read-only (a past conversation the widget's
   * History opened, redrawn by `chatMessagesFromTurns`): the same rating turn as `rate`, emitted
   * in the current conversation, naming the rated one (`input.ratedConversationId`,
   * `input.ratedSeq`). The engine keeps no state of it (the caller shows the new rating). Any
   * status. Throws on a message that is not an answer (`isChatAnswer`), one of the current
   * conversation (use `rate`), or another value.
   */
  rateStored(value: ChatRating | null, message: ChatMessage): void;
  /**
   * A serialisable copy of the conversation for {@link ChatEngine.restore} (e.g. a guest's tab
   * copy). `null` while `idle` or `running` (only a settled conversation is saved).
   */
  snapshot(): ChatEngineSnapshot | null;
  /**
   * Resumes a conversation from {@link ChatEngine.snapshot}: same conversation id, transcript,
   * answers, visited nodes and turn numbering; no node runs and no turn is emitted. Only valid
   * when `idle`. Throws on another tenant, a changed tree, an unknown current node or another
   * snapshot version.
   */
  restore(snapshot: ChatEngineSnapshot): void;
  /**
   * Continues a conversation rebuilt from its stored turns (`chatConversationFromTurns`), on this
   * tree whatever tree it ran on: same conversation id, transcript, answers, visited nodes,
   * typed count, ratings and turn numbering; status `waiting`, no node runs and no turn is
   * emitted. A current node the tree lacks leaves no current step; menus whose node or reply
   * left the tree show those replies disabled (`disabledChoices`). With `welcome`, the visitor's
   * welcome step then runs below the transcript (its turns continue the numbering). Only valid
   * when `idle`.
   */
  resume(
    conversation: ChatConversationState,
    options?: ChatResumeOptions
  ): Promise<void>;
  /**
   * Aborts anything running, clears the transcript and starts a new conversation (new
   * `conversationId`, the welcome step runs). Offered to the visitor as the widget header's « New
   * conversation »; the previous conversation's turns stay stored.
   */
  restart(): Promise<void>;
  /** Replaces the app facts. Guards of later nodes and `canType` use the new facts. */
  setFacts(facts: ChatFacts): void;
  getState(): ChatEngineState;
  /** `useSyncExternalStore`-compatible. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}
