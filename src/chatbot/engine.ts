// packages/features/ai/src/chatbot/engine.ts

/**
 * @fileoverview Headless chatbot engine
 * @description Runs a decision tree (`ChatTree`) for one conversation: executes nodes,
 * keeps the transcript and answers, gives every typed message its router outcome (another
 * topic, on topic for the waiting step, a framework-reserved intent, out of scope, unclear,
 * abuse, blocked), and emits one `ChatTurnRecord`
 * per user and bot turn (answer level, outputs, cost) for storage. Channel-neutral:
 * the web widget and a future voice channel render the same outputs.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatActionNode,
  ChatActor,
  ChatAudience,
  ChatAnswers,
  ChatChoice,
  ChatCost,
  ChatFacts,
  ChatGenerateNode,
  ChatLevel,
  ChatMenuNode,
  ChatNode,
  ChatPromptNode,
  ChatProposeNode,
  ChatOutput,
  ChatRating,
  ChatReplyId,
  ChatRouting,
  ChatText,
  ChatTurnRecord,
} from '@donotdev/core';
import {
  CHAT_AUDIENCES,
  CHAT_CONTACT_NODE,
  CHAT_GENERATED_TEXT_KEY,
  CHAT_KNOWLEDGE_TEXT_KEY,
  CHAT_PROPOSE,
  CHAT_REPLIES,
  CHAT_RESERVED_INTENTS,
  CHAT_ROUTE,
  CHAT_RATINGS,
  CHAT_VISITED_FACT_PREFIX,
  CHATBOT_SESSION_FACTS,
  chatWelcomeNode,
  handleError,
} from '@donotdev/core';

import { evaluateCondition } from './conditions';
import { CHAT_SNAPSHOT_VERSION } from './types';
import type {
  ChatConversationState,
  ChatEngine,
  ChatEngineConfig,
  ChatEngineSnapshot,
  ChatEngineState,
  ChatFaqAnswer,
  ChatGeneratorResult,
  ChatMessage,
  ChatProposerResult,
  ChatResumeOptions,
  ChatRouterCandidate,
} from './types';

const DEFAULT_MAX_STEPS = 50;

/**
 * Texts the engine says itself (the `ai` namespace, quoted: every channel translates them like
 * tree texts).
 */
const ENGINE_TEXTS = {
  recovery: { key: 'ai:chatbot.recovery.text' },
  /** An abusive typed message (`CHAT_ROUTE.ABUSE`). */
  abuse: { key: 'ai:chatbot.abuse.text' },
  /** The visitor is blocked after repeated abuse or unclear messages (`CHAT_ROUTE.BLOCKED`). */
  blocked: { key: 'ai:chatbot.blocked.text' },
  /** « Otherwise, I can help you with: », between the joke and the scope. */
  jokeScope: { key: 'ai:chatbot.replies.jokeScope' },
} as const satisfies Record<string, ChatText>;

/** The framework's line of each engine reply a tree may reword ({@link CHAT_REPLIES}). */
const FRAMEWORK_REPLIES: Readonly<Record<ChatReplyId, ChatText>> = {
  ...(Object.fromEntries(
    CHAT_REPLIES.map((id) => [id, { key: `ai:chatbot.replies.${id}` }])
  ) as Record<ChatReplyId, ChatText>),
  contactButton: { key: 'ai:chatbot.recovery.contact' },
};

/**
 * Ids of the engine's own steps (never tree ids), with framework texts. The hand-over, the only
 * one (`CONTACT`, `CHAT_CONTACT_NODE`, with `contactAction`): run by a press of a button leading
 * straight to it, else its offer (`CONTACT_OFFER`: `replies.contact` and the hand-over button).
 * Every hand-over button is titled `replies.contactButton`. `CONTACT_OFFER` is the engine's one
 * fallback: a jump to a missing node, a blocked visitor and the reserved `contact` intent end
 * on it (without `contactAction`: « I can't go further here », `END`, or the line alone).
 * Typed text: the replies a tree may reword (`ChatTree.replies`, {@link CHAT_REPLY_NODES}):
 * `OUT_OF_SCOPE` (its line, the tree's `scope`, the hand-over button), `UNCLEAR`, `GOODBYE`,
 * `THANKS`, `IS_AI` (then the `scope`), `JOKE` (then « Otherwise, I can help you with: » and the
 * `scope`), `CONTACT_OFFER`; « please stay courteous » (`ABUSE`); « conversation blocked », then
 * `CONTACT_OFFER` (`BLOCKED`). The reserved `faq` intent's answer (`FAQ`, a tree with
 * `knowledge`): the matching knowledge entry's answer verbatim, else `OUT_OF_SCOPE`. Every
 * typed-text step leaves the visitor at their step ({@link CHAT_STAYING_NODES}); after `BLOCKED`
 * typing is closed for the rest of the conversation.
 */
export const CHAT_RECOVERY_NODES = {
  CONTACT: CHAT_CONTACT_NODE,
  CONTACT_OFFER: `@action:${CHAT_CONTACT_NODE}`,
  END: '@recovery:end',
  OUT_OF_SCOPE: '@outOfScope',
  UNCLEAR: '@unclear',
  GOODBYE: '@goodbye',
  THANKS: '@thanks',
  IS_AI: '@isAI',
  JOKE: '@joke',
  ABUSE: '@abuse',
  BLOCKED: '@blocked',
  FAQ: '@faq',
} as const;

/**
 * Prefix of an action step's offer (`@action:<nodeId>`): the step's line and one button leading
 * straight to it. An action runs only from a press of the button leading straight to it; reached
 * any other way, the engine shows this offer instead (owner 2026-12-08).
 */
export const CHAT_ACTION_OFFER_PREFIX = '@action:';

/**
 * The engine step of each reply a tree may reword that is a step ({@link CHAT_RECOVERY_NODES};
 * `contactButton` is a title).
 */
export const CHAT_REPLY_NODES = {
  outOfScope: CHAT_RECOVERY_NODES.OUT_OF_SCOPE,
  unclear: CHAT_RECOVERY_NODES.UNCLEAR,
  goodbye: CHAT_RECOVERY_NODES.GOODBYE,
  thanks: CHAT_RECOVERY_NODES.THANKS,
  isAI: CHAT_RECOVERY_NODES.IS_AI,
  joke: CHAT_RECOVERY_NODES.JOKE,
  contact: CHAT_RECOVERY_NODES.CONTACT_OFFER,
} as const satisfies Record<Exclude<ChatReplyId, 'contactButton'>, string>;

/**
 * The engine's steps that answer typed text without moving the visitor (`currentNodeId` stays: a
 * waiting step keeps waiting, a menu stays the live one): the replies, `ABUSE`, `BLOCKED` and
 * the knowledge answer (`FAQ`).
 */
export const CHAT_STAYING_NODES: ReadonlySet<string> = new Set([
  ...Object.values(CHAT_REPLY_NODES),
  CHAT_RECOVERY_NODES.ABUSE,
  CHAT_RECOVERY_NODES.BLOCKED,
  CHAT_RECOVERY_NODES.FAQ,
]);

/**
 * What led straight to the node a run starts on: a press of its button (an action runs only so)
 * or the visitor's typed text routed to it (a `generate` step answers it).
 */
type ChatTrigger = 'press' | { readonly text: string };

/** The engine step of each router answer that is no candidate. */
const OUTCOME_NODES: Readonly<Record<string, string>> = {
  [CHAT_ROUTE.OUT_OF_SCOPE]: CHAT_RECOVERY_NODES.OUT_OF_SCOPE,
  [CHAT_ROUTE.UNCLEAR]: CHAT_RECOVERY_NODES.UNCLEAR,
  [CHAT_ROUTE.ABUSE]: CHAT_RECOVERY_NODES.ABUSE,
  [CHAT_ROUTE.BLOCKED]: CHAT_RECOVERY_NODES.BLOCKED,
};

/** Short stable hash (FNV-1a, 32 bits, hex) of a tree's JSON: snapshots of another tree are refused. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function toTexts(text: ChatText | readonly ChatText[] | undefined): ChatText[] {
  if (text === undefined) return [];
  return 'key' in text ? [text] : [...text];
}

/**
 * The wording of a line to say now (`ChatText.alt`): one key of `[key, ...alt]`, at random among
 * those `shown` does not hold yet; once all were shown, any but the last one shown. The result
 * carries the chosen key, the line's params and nothing else (no `alt`, no `when`).
 *
 * @param text - The line
 * @param shown - Keys already shown in the conversation → position of their last showing
 * @param random - Number in [0, 1)
 * @returns The line as said
 */
function pickWording(
  text: ChatText,
  shown: ReadonlyMap<string, number>,
  random: () => number
): ChatText {
  const { key, params, alt } = text;
  const said = (chosen: string): ChatText => ({
    key: chosen,
    ...(params ? { params } : {}),
  });
  if (!alt || alt.length === 0) return said(key);
  const keys = [key, ...alt];
  const fresh = keys.filter((k) => !shown.has(k));
  let pool = fresh;
  if (pool.length === 0) {
    const last = keys.reduce((a, b) => ((shown.get(b) ?? -1) > (shown.get(a) ?? -1) ? b : a));
    pool = keys.filter((k) => k !== last);
  }
  const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  return said(pool[index] ?? key);
}

/**
 * True when a message is a bot answer the visitor can rate: every bot message recorded by a turn
 * that shows something (text, menu, cards, error), any place in the transcript (owner 2026-12-05: 👎 👍 everywhere; rating only some messages told the
 * visitor which ones were scripted).
 *
 * @param message - A transcript message
 * @returns Whether `engine.rate(value, message.id)` accepts it
 *
 * @example
 * ```ts
 * state.messages.filter(isChatAnswer); // the answers that show 👎 👍
 * ```
 */
export function isChatAnswer(message: ChatMessage): boolean {
  return (
    message.actor === 'bot' &&
    message.seq !== undefined &&
    message.conversationId !== undefined &&
    message.outputs.some(
      (output) => output.type !== 'action' && output.type !== 'pending'
    )
  );
}

/**
 * Creates the chatbot engine for one conversation.
 *
 * @param config - Tenant, facts, channel and registries (resolvers, actions, router)
 * @returns The engine. Call `start()` to begin.
 * @throws Error from `choose`/`type` on invalid input or when the engine is busy;
 * from a run on a missing node, resolver or action handler, or when the loop guard trips.
 *
 * @example
 * ```ts
 * const engine = createChatEngine({
 *   tenant, facts: { signedIn: true }, channel: 'web',
 *   resolvers: { orderStatus }, actions: { openCart },
 *   onTurn: (turn) => saveTurn(turn),
 * });
 * await engine.start();
 * await engine.choose('orders');
 * ```
 */
export function createChatEngine(config: ChatEngineConfig): ChatEngine {
  const { tenant, channel } = config;
  const tree = tenant.tree;
  const now = config.now ?? (() => new Date());
  const createId = config.createId ?? (() => globalThis.crypto.randomUUID());
  const maxSteps = config.maxSteps ?? DEFAULT_MAX_STEPS;
  const random = config.random ?? Math.random;
  const treeFingerprint = fingerprint(JSON.stringify(tree));

  let facts: ChatFacts = config.facts;
  let conversationId = config.conversationId ?? createId();
  let seq = 0;
  let controller = new AbortController();
  let status: ChatEngineState['status'] = 'idle';
  let messages: readonly ChatMessage[] = [];
  let currentNodeId: string | null = null;
  let answers: Readonly<Record<string, ChatAnswers>> = {};
  /** Nodes run in this conversation, exposed to guards as `visited:<nodeId>` facts. */
  let visited = new Set<string>();
  /** Typed messages accepted in this conversation (`freeText.maxMessages`). */
  let typed = 0;
  /** The visitor's answer ratings: rated bot message id → rating (`rate`, history). */
  let ratings = new Map<string, ChatRating>();
  const listeners = new Set<() => void>();

  /** Facts handed to resolvers, actions and the router: the app's, plus `channel`. */
  const appFacts = (): ChatFacts => ({ ...facts, channel });

  /** Facts guards evaluate: the app's facts plus `visited:<nodeId>` for nodes already run. */
  const guardFacts = (): ChatFacts => {
    const merged: Record<string, ChatFacts[string]> = { ...appFacts() };
    for (const id of visited) merged[`${CHAT_VISITED_FACT_PREFIX}${id}`] = true;
    return merged;
  };

  /** Free-text policy when the tree allows typing right now (ignores the status and the cap). */
  const typingPolicy = () => {
    const ft = tree.freeText;
    const router = config.router;
    if (!ft || !router) return null;
    return evaluateCondition(ft.when, guardFacts()) ? { ft, router } : null;
  };

  const capReached = (ft: { maxMessages?: number }) =>
    ft.maxMessages !== undefined && typed >= ft.maxMessages;

  /** Free-text policy when typing is accepted right now (ignores the status). */
  const typing = () => {
    const policy = typingPolicy();
    return policy && !capReached(policy.ft) ? policy : null;
  };

  /** A reply's lines: the tree's (`tree.replies`), else the framework's. */
  const reply = (id: ChatReplyId): readonly ChatText[] =>
    tree.replies?.[id] ?? [FRAMEWORK_REPLIES[id]];
  /** The title of every hand-over button (`replies.contactButton`, one line). */
  const contactLabel = reply('contactButton')[0]!;

  /**
   * The button leading straight to action step `id`, titled by its `label`, else the action's
   * (`actionLabels`).
   */
  const buttonTo = (id: string, node: ChatActionNode): ChatChoice => {
    const label = node.label ?? config.actionLabels?.[node.action];
    if (!label) {
      throw new Error(
        `Chatbot action step "${id}" has no button title: set its \`label\` or the action's in the contract`
      );
    }
    return { id: node.action, label, next: id };
  };

  /** The engine's hand-over step (with `contactAction`): every hand-over button leads to it. */
  const contact = config.contactAction;
  const handover: ChatActionNode | undefined =
    contact === undefined ? undefined : { kind: 'action', action: contact, label: contactLabel };

  /**
   * The engine's own steps (see {@link CHAT_RECOVERY_NODES}): with the hand-over, the ones
   * offering it are menus with the hand-over button; without, their lines alone.
   */
  const withContact = (text: ChatText | readonly ChatText[]): ChatNode =>
    handover
      ? { kind: 'menu', text, choices: [buttonTo(CHAT_RECOVERY_NODES.CONTACT, handover)] }
      : { kind: 'message', text };

  /**
   * A reply's button title: a tree reply to the hand-over has none of its own (validated), it
   * shows `replies.contactButton` like every hand-over button.
   */
  const titleOf = (choice: ChatChoice): ChatText => {
    const label = choice.next === CHAT_RECOVERY_NODES.CONTACT ? contactLabel : choice.label;
    if (!label) throw new Error(`Chatbot reply "${choice.id}" has no label`);
    return label;
  };
  const scope = tree.scope ?? [];
  /**
   * Where the conversation goes when it has nowhere to go (owner 2026-12-08): a blocked visitor,
   * and (through `recoveryExit`) a missing step or a failed step without `onError`. The tree's
   * `fallback`; absent, the hand-over's offer (with `contactAction`).
   */
  const fallback: string | undefined =
    tree.fallback ?? (handover ? CHAT_RECOVERY_NODES.CONTACT_OFFER : undefined);
  const recoveryNodes: Readonly<Record<string, ChatNode>> = {
    [CHAT_RECOVERY_NODES.END]: { kind: 'message', text: ENGINE_TEXTS.recovery },
    [CHAT_RECOVERY_NODES.OUT_OF_SCOPE]: withContact([...reply('outOfScope'), ...scope]),
    [CHAT_RECOVERY_NODES.UNCLEAR]: withContact(reply('unclear')),
    [CHAT_RECOVERY_NODES.GOODBYE]: { kind: 'message', text: reply('goodbye') },
    [CHAT_RECOVERY_NODES.THANKS]: { kind: 'message', text: reply('thanks') },
    [CHAT_RECOVERY_NODES.IS_AI]: { kind: 'message', text: [...reply('isAI'), ...scope] },
    [CHAT_RECOVERY_NODES.JOKE]: {
      kind: 'message',
      text: [...reply('joke'), ENGINE_TEXTS.jokeScope, ...scope],
    },
    [CHAT_RECOVERY_NODES.CONTACT_OFFER]: withContact(reply('contact')),
    [CHAT_RECOVERY_NODES.ABUSE]: { kind: 'message', text: ENGINE_TEXTS.abuse },
    [CHAT_RECOVERY_NODES.BLOCKED]: {
      kind: 'message',
      text: ENGINE_TEXTS.blocked,
      ...(fallback !== undefined ? { next: fallback } : {}),
    },
    ...(handover ? { [CHAT_RECOVERY_NODES.CONTACT]: handover } : {}),
  };

  /** A tree node or one of the engine's recovery steps; undefined when neither has `id`. */
  const ownNode = (id: string): ChatNode | undefined =>
    Object.hasOwn(tree.nodes, id)
      ? tree.nodes[id]
      : Object.hasOwn(recoveryNodes, id)
        ? recoveryNodes[id]
        : undefined;

  /**
   * The offer of action step `id` ({@link CHAT_ACTION_OFFER_PREFIX}): its line and one button
   * leading straight to it (`buttonTo`).
   */
  const actionOffer = (id: string): ChatMenuNode | undefined => {
    const node = ownNode(id);
    if (node?.kind !== 'action') return undefined;
    return {
      kind: 'menu',
      ...(node.text ? { text: node.text } : {}),
      choices: [buttonTo(id, node)],
    };
  };

  /**
   * A tree node, a recovery step or an action step's offer (the hand-over's is a recovery step,
   * `CONTACT_OFFER`); undefined when none has `id`.
   */
  const findNode = (id: string): ChatNode | undefined =>
    ownNode(id) ??
    (id.startsWith(CHAT_ACTION_OFFER_PREFIX)
      ? actionOffer(id.slice(CHAT_ACTION_OFFER_PREFIX.length))
      : undefined);

  /**
   * The current node when it waits for typed text (a `prompt` or `propose` step: open to typing
   * whatever `freeText` says, not counted against `maxMessages`), else null.
   */
  const waitingStep = (): ChatPromptNode | ChatProposeNode | null => {
    if (currentNodeId === null) return null;
    const node = findNode(currentNodeId);
    return node?.kind === 'prompt' || node?.kind === 'propose' ? node : null;
  };

  /**
   * The visitor was blocked in this conversation (the route answered `CHAT_ROUTE.BLOCKED`: the
   * transcript holds the `BLOCKED` step): typing stays closed until a restart.
   */
  const isBlocked = (): boolean =>
    messages.some((message) => message.nodeId === CHAT_RECOVERY_NODES.BLOCKED);

  /** The latest answer (`isChatAnswer`): what `rate` applies to without a message id. */
  const latestAnswer = (): ChatMessage | null => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i]!;
      if (isChatAnswer(message)) return message;
    }
    return null;
  };

  /**
   * Replies of the transcript's messages that cannot be picked now, by the message's node id:
   * a menu reply whose `when` is false, or (a resumed conversation's menu) whose node or reply is
   * gone from the current tree.
   */
  const disabledChoices = (): Record<string, readonly string[]> => {
    const disabled: Record<string, Set<string>> = {};
    const g = guardFacts();
    for (const message of messages) {
      if (message.actor !== 'bot') continue;
      const off = message.outputs.flatMap((output) => {
        if (output.type !== 'choices') return [];
        const node = findNode(output.nodeId);
        const live = node?.kind === 'menu' ? node.choices : [];
        return output.choices
          .filter((shown) => {
            const choice = live.find((c) => c.id === shown.id);
            return !choice || (choice.when !== undefined && !evaluateCondition(choice.when, g));
          })
          .map((c) => c.id);
      });
      if (off.length === 0) continue;
      const set = (disabled[message.nodeId] ??= new Set<string>());
      for (const id of off) set.add(id);
    }
    return Object.fromEntries(
      Object.entries(disabled).map(([nodeId, ids]) => [nodeId, [...ids]])
    );
  };

  const buildState = (): ChatEngineState => {
    const policy = typingPolicy();
    return {
      status,
      messages,
      currentNodeId,
      answers,
      canType:
        status === 'waiting' &&
        !isBlocked() &&
        (waitingStep() !== null || (policy !== null && !capReached(policy.ft))),
      typingLimitReached: policy !== null && capReached(policy.ft),
      ratings: Object.fromEntries(ratings),
      disabledChoices: disabledChoices(),
      conversationId,
    };
  };

  let state = buildState();

  const commit = () => {
    state = buildState();
    for (const listener of [...listeners]) listener();
  };

  // --- Transcript and turns ------------------------------------------------

  const appendMessage = (
    actor: ChatActor,
    nodeId: string,
    outputs: readonly ChatOutput[],
    choiceId?: string,
    menuMessageId?: string
  ): string => {
    const id = createId();
    messages = [
      ...messages,
      {
        id,
        actor,
        nodeId,
        outputs,
        at: now().toISOString(),
        ...(choiceId !== undefined ? { choiceId } : {}),
        ...(menuMessageId !== undefined ? { menuMessageId } : {}),
      },
    ];
    commit();
    return id;
  };

  /**
   * Keys of the wordings shown in this conversation → position of their last showing (the
   * transcript's text and pending lines): the wording picks avoid repeats.
   */
  const shownWordings = (): Map<string, number> => {
    const shown = new Map<string, number>();
    let position = 0;
    for (const message of messages) {
      for (const output of message.outputs) {
        position += 1;
        if (output.type === 'text') shown.set(output.text.key, position);
        else if (output.type === 'pending' && output.text)
          shown.set(output.text.key, position);
      }
    }
    return shown;
  };

  /**
   * Says lines in order: each in one of its wordings (`pickWording`), a line said earlier in the
   * same batch counting as shown.
   */
  const sayLines = (lines: readonly ChatText[]): ChatText[] => {
    const shown = shownWordings();
    let position = Math.max(0, ...shown.values());
    return lines.map((line) => {
      const said = pickWording(line, shown, random);
      position += 1;
      shown.set(said.key, position);
      return said;
    });
  };

  /**
   * Text outputs of a node's lines: a line whose `when` is false on the guard facts is left out;
   * each line is said in one of its wordings.
   */
  const textOutputs = (
    text: ChatText | readonly ChatText[] | undefined
  ): ChatOutput[] => {
    const g = guardFacts();
    const lines = toTexts(text).filter(
      (line) => !line.when || evaluateCondition(line.when, g)
    );
    return sayLines(lines).map((said): ChatOutput => ({ type: 'text', text: said }));
  };

  /** A lookup's outputs as said: each text line in one of its wordings (`ChatText.alt`). */
  const sayOutputs = (outputs: readonly ChatOutput[]): readonly ChatOutput[] => {
    const texts = outputs.flatMap((output) =>
      output.type === 'text' ? [output.text] : []
    );
    if (!texts.some((text) => text.alt !== undefined)) return outputs;
    const said = sayLines(texts);
    let index = 0;
    return outputs.map((output): ChatOutput =>
      output.type === 'text' ? { type: 'text', text: said[index++]! } : output
    );
  };

  /** Sets the `seq` and conversation of the turn that recorded a message (no commit). */
  const setSeq = (id: string, value: number) => {
    messages = messages.map((m) => (m.id === id ? { ...m, seq: value, conversationId } : m));
  };

  /** Marks a visitor message saved (its turn is stored); gone after a restart: no-op. */
  const markSaved = (id: string) => {
    if (!messages.some((m) => m.id === id && m.saved !== true)) return;
    messages = messages.map((m) => (m.id === id ? { ...m, saved: true } : m));
    commit();
  };

  const replaceMessage = (id: string, outputs: readonly ChatOutput[]) => {
    messages = messages.map((m) => (m.id === id ? { ...m, outputs } : m));
    commit();
  };

  const removeMessage = (id: string) => {
    messages = messages.filter((m) => m.id !== id);
    commit();
  };

  const emitTurn = (
    actor: ChatActor,
    nodeId: string,
    level: ChatLevel,
    outputs: readonly ChatOutput[],
    input?: ChatTurnRecord['input'],
    cost?: ChatCost,
    /**
     * The message this turn records: it gets the turn's `seq`; a visitor message is marked
     * `saved` once the turn is.
     */
    messageId?: string
  ): number => {
    seq += 1;
    const turn: ChatTurnRecord = {
      conversationId,
      tenantId: tenant.id,
      ...(tenant.treeVersion !== undefined ? { treeVersion: tenant.treeVersion } : {}),
      seq,
      at: now().toISOString(),
      channel,
      actor,
      nodeId,
      level,
      ...(input ? { input } : {}),
      outputs,
      ...(cost ? { cost } : {}),
    };
    if (messageId !== undefined) setSeq(messageId, turn.seq);
    const saving = config.onTurn?.(turn);
    if (messageId !== undefined && actor === 'bot') commit();
    if (messageId !== undefined && actor === 'user') {
      if (saving instanceof Promise) {
        commit();
        // A rejected save is reported by the sink; the message keeps no tick.
        saving.then(
          () => markSaved(messageId),
          () => {}
        );
      } else {
        markSaved(messageId);
      }
    }
    return turn.seq;
  };

  // --- Node execution ------------------------------------------------------

  const visibleChoices = (node: ChatMenuNode): ChatChoice[] => {
    const g = guardFacts();
    return node.choices.filter((c) => !c.when || evaluateCondition(c.when, g));
  };

  const getNode = (id: string): ChatNode => {
    const node = findNode(id);
    if (!node) throw new Error(`Chatbot tree has no node "${id}"`);
    return node;
  };

  /** Missing node ids already reported (each once per conversation engine). */
  const reportedMissing = new Set<string>();

  /**
   * A jump to a node the tree does not have (an id the app's code passes, a step renamed or
   * deleted in the editor, a part the audience's cut removed): reported once through the
   * framework's error path, with the bot, the missing id and where the jump came from.
   */
  const reportMissing = (id: string, from: string) => {
    if (reportedMissing.has(id)) return;
    reportedMissing.add(id);
    handleError(
      new Error(
        `Chatbot "${tenant.id}": no node "${id}" (jump from ${from}); the conversation took its recovery exit`
      ),
      { context: { bot: tenant.id, node: id, from }, showNotification: false }
    );
  };

  /**
   * Where a jump to a missing node, or a failed step without `onError`, lands, never a crash: the
   * `fallback` (the tree's, else the hand-over's offer); without one, « I can't go further here »
   * alone (the conversation waits).
   */
  const recoveryExit = fallback ?? CHAT_RECOVERY_NODES.END;

  /**
   * Runs one node. Returns the next node id, or undefined to stop the chain. `by`: what led
   * straight to this node, a press of its button or the visitor's typed text routed to it.
   */
  const runNode = async (
    id: string,
    node: ChatNode,
    signal: AbortSignal,
    by?: ChatTrigger
  ): Promise<string | undefined> => {
    // The one action rule (owner 2026-12-08, « we never do, we display »): an action runs only
    // from a press of the button leading straight to it. Reached any other way (typed text, a
    // chain, a welcome step, a lookup, recovery, a resume), its offer shows that button instead.
    if (node.kind === 'action' && by !== 'press') return `${CHAT_ACTION_OFFER_PREFIX}${id}`;
    const level: ChatLevel = node.level ?? 'L0';
    visited.add(id);

    switch (node.kind) {
      case 'message': {
        const outputs = textOutputs(node.text);
        const messageId = appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs, undefined, undefined, messageId);
        return node.next;
      }

      case 'menu': {
        const visible = visibleChoices(node);
        const outputs = textOutputs(node.text);
        if (visible.length > 0) {
          outputs.push({
            type: 'choices',
            nodeId: id,
            choices: visible.map((c) => ({ id: c.id, label: titleOf(c) })),
          });
        }
        const messageId = appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs, undefined, undefined, messageId);
        if (visible.length > 0) {
          status = 'waiting';
          commit();
        }
        return undefined;
      }

      case 'action': {
        const handler = config.actions?.[node.action];
        if (!handler) {
          throw new Error(
            `Chatbot action "${node.action}" (node "${id}") is not registered in the engine actions`
          );
        }
        const outputs: ChatOutput[] = [
          ...textOutputs(node.text),
          {
            type: 'action',
            action: node.action,
            ...(node.payload ? { payload: node.payload } : {}),
          },
        ];
        const messageId = appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs, undefined, undefined, messageId);
        await handler(node.payload, {
          nodeId: id,
          facts: appFacts(),
          conversationId,
          channel,
        });
        return signal.aborted ? undefined : node.next;
      }

      case 'prompt':
      case 'propose': {
        // The question; typing opens at the step (its own limit), whatever `freeText` says.
        const outputs = textOutputs(node.text);
        const messageId = appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs, undefined, undefined, messageId);
        status = 'waiting';
        commit();
        return undefined;
      }

      case 'resolve': {
        const resolver = config.resolvers?.[node.resolver];
        if (!resolver) {
          throw new Error(
            `Chatbot resolver "${node.resolver}" (node "${id}") is not registered in the engine resolvers`
          );
        }
        const pendingText = node.pending ? sayLines([node.pending])[0] : undefined;
        const pendingId = appendMessage('bot', id, [
          { type: 'pending', ...(pendingText ? { text: pendingText } : {}) },
        ]);
        let result;
        try {
          result = await resolver({
            nodeId: id,
            facts: appFacts(),
            answers,
            conversationId,
            tenant,
            channel,
            signal,
          });
        } catch {
          if (signal.aborted) return undefined;
          removeMessage(pendingId);
          emitTurn('bot', id, level, []);
          return node.onError ?? recoveryExit;
        }
        if (signal.aborted) return undefined;
        const outputs = sayOutputs(result.outputs);
        emitTurn(
          'bot',
          id,
          result.level ?? level,
          outputs,
          undefined,
          result.cost,
          pendingId
        );
        replaceMessage(pendingId, outputs);
        return result.next ?? node.next;
      }

      case 'generate':
        if (typeof by !== 'object') {
          throw new Error(
            `Chatbot generate step "${id}" runs only from typed text routed to it (a tree intent's next)`
          );
        }
        return generateAt(id, node, by.text, signal);
    }
  };

  /**
   * A `generate` step answering `text`: the typing dots, then the model's reply as a text whose
   * words are `rendered` (the only copy), then `next`. A refused reply is never shown: kept on
   * the step's turn (`input.refused`); refused or failed, the conversation goes to `onError`,
   * else the fallback (`recoveryExit`).
   */
  const generateAt = async (
    id: string,
    node: ChatGenerateNode,
    text: string,
    signal: AbortSignal
  ): Promise<string | undefined> => {
    const generator = config.generate;
    if (!generator) {
      throw new Error(`Chatbot generate step "${id}" needs the engine's generate function`);
    }
    const pendingId = appendMessage('bot', id, [{ type: 'pending' }]);
    let result: ChatGeneratorResult;
    try {
      result = await generator({ nodeId: id, text, signal });
    } catch {
      if (signal.aborted) return undefined;
      removeMessage(pendingId);
      emitTurn('bot', id, 'L3', []);
      return node.onError ?? recoveryExit;
    }
    if (signal.aborted) return undefined;
    if (result.refused) {
      removeMessage(pendingId);
      emitTurn('bot', id, 'L3', [], { refused: result.text }, result.cost);
      return node.onError ?? recoveryExit;
    }
    const outputs: ChatOutput[] = [
      { type: 'text', text: { key: CHAT_GENERATED_TEXT_KEY, rendered: result.text } },
    ];
    emitTurn('bot', id, 'L3', outputs, undefined, result.cost, pendingId);
    replaceMessage(pendingId, outputs);
    return node.next;
  };

  /**
   * Runs the chain from `startId` until a node waits or the chain ends. A jump to a missing node
   * takes the recovery exit (`recoveryExit`). `from` says where the first jump came from (logs);
   * `by`: the run starts from a button press or typed text routed to `startId`, the only node
   * run as reached that way.
   */
  const run = async (
    startId: string,
    signal: AbortSignal,
    from: string,
    by?: ChatTrigger
  ): Promise<void> => {
    try {
      let nextId: string | undefined = startId;
      let origin = from;
      let hops = 0;
      while (nextId !== undefined) {
        hops += 1;
        if (hops > maxSteps) {
          throw new Error(
            `Chatbot tree loop: more than ${maxSteps} nodes in one run (at node "${nextId}")`
          );
        }
        if (findNode(nextId) === undefined) {
          reportMissing(nextId, origin);
          nextId = recoveryExit;
        }
        const id: string = nextId;
        const node = getNode(id);
        currentNodeId = id;
        nextId = await runNode(id, node, signal, hops === 1 ? by : undefined);
        origin = `next of "${id}"`;
        if (signal.aborted) return;
      }
      // The conversation never ends (owner 2026-12-04): a finished branch waits; typing stays
      // open where the tree allows it and every menu above stays tappable.
      if (status === 'running') {
        status = 'waiting';
        commit();
      }
    } catch (error) {
      if (signal.aborted) return;
      status = 'waiting';
      commit();
      throw error;
    }
  };

  // --- Inputs --------------------------------------------------------------

  const assertWaiting = () => {
    if (status !== 'waiting') {
      throw new Error(
        `Chatbot is not waiting for input (status "${status}")`
      );
    }
  };

  const currentNode = (): ChatNode => {
    if (currentNodeId === null) throw new Error('Chatbot has no current node');
    return getNode(currentNodeId);
  };

  // --- Public API ----------------------------------------------------------

  /**
   * The visitor's welcome step (`chatWelcomeNode`): their level is the `audience` fact
   * (`CHATBOT_SESSION_FACTS.AUDIENCE`, set by the published bot to its release's level); a tree
   * run without levels (no such fact) is `public`.
   */
  const startNode = (): string => {
    const level = appFacts()[CHATBOT_SESSION_FACTS.AUDIENCE] ?? 'public';
    if (!CHAT_AUDIENCES.includes(level as ChatAudience)) {
      throw new Error(`Chatbot audience fact "${String(level)}" is not a level (CHAT_AUDIENCES)`);
    }
    const node = chatWelcomeNode(tree.welcome, level as ChatAudience);
    if (node === undefined) {
      throw new Error(`Chatbot tree has no welcome step for level "${String(level)}" or below`);
    }
    return node;
  };

  const start = async (at?: string): Promise<void> => {
    if (status !== 'idle') {
      throw new Error(`Chatbot already started (status "${status}")`);
    }
    const first = at ?? startNode();
    status = 'running';
    commit();
    await run(
      first,
      controller.signal,
      at === undefined ? 'a welcome step' : 'the entry node the app passed'
    );
  };

  /**
   * The menu `nodeId` the visitor answers: the waiting menu by default. A menu the transcript
   * never showed is refused.
   */
  const menuToAnswer = (nodeId: string | undefined): [string, ChatMenuNode] => {
    if (nodeId === undefined) {
      assertWaiting();
      const node = currentNode();
      if (node.kind !== 'menu' || currentNodeId === null) {
        throw new Error(`Chatbot is not waiting on a menu (node "${currentNodeId}")`);
      }
      return [currentNodeId, node];
    }
    if (status !== 'waiting') {
      throw new Error(`Chatbot is not waiting for input (status "${status}")`);
    }
    const node = findNode(nodeId);
    if (node?.kind !== 'menu') {
      throw new Error(`Chatbot node "${nodeId}" is not a menu`);
    }
    return [nodeId, node];
  };

  /**
   * The ids of the replies the transcript showed for menu `nodeId` (any of its messages): a
   * reply is checked against what the visitor saw (a reply hidden when the menu ran stays
   * absent), never a live re-evaluation of its visibility; its availability is its `when` now.
   */
  const shownChoiceIds = (nodeId: string): Set<string> => {
    const ids = new Set<string>();
    for (const message of messages) {
      if (message.actor !== 'bot' || message.nodeId !== nodeId) continue;
      for (const output of message.outputs) {
        if (output.type === 'choices' && output.nodeId === nodeId) {
          output.choices.forEach((c) => ids.add(c.id));
        }
      }
    }
    return ids;
  };

  /**
   * Where a reply was pressed: the message `menuMessageId`, else the latest message whose menu
   * `nodeId` showed it, with the label it showed there (a stored menu's verbatim one), or
   * undefined when none did.
   */
  const pressedOn = (nodeId: string, choiceId: string, menuMessageId?: string) => {
    const message = messages.findLast(
      (candidate) =>
        (menuMessageId === undefined || candidate.id === menuMessageId) &&
        candidate.actor === 'bot' &&
        candidate.outputs.some(
          (output) =>
            output.type === 'choices' &&
            output.nodeId === nodeId &&
            output.choices.some((c) => c.id === choiceId)
        )
    );
    const label = message?.outputs
      .flatMap((output) =>
        output.type === 'choices' && output.nodeId === nodeId ? output.choices : []
      )
      .find((c) => c.id === choiceId)?.label;
    return message && label ? { message, label } : undefined;
  };

  const choose = async (
    choiceId: string,
    menuId?: string,
    menuMessageId?: string
  ): Promise<void> => {
    const [nodeId, node] = menuToAnswer(menuId);
    const choice = shownChoiceIds(nodeId).has(choiceId)
      ? node.choices.find((c) => c.id === choiceId)
      : undefined;
    if (!choice) {
      throw new Error(
        `Choice "${choiceId}" is not available in menu "${nodeId}"`
      );
    }
    if (choice.when && !evaluateCondition(choice.when, guardFacts())) {
      throw new Error(
        `Choice "${choiceId}" of menu "${nodeId}" cannot be picked now (its condition is false)`
      );
    }
    const pressed = pressedOn(nodeId, choiceId, menuMessageId);
    if (!pressed) {
      throw new Error(
        `Message "${menuMessageId}" never showed choice "${choiceId}" of menu "${nodeId}"`
      );
    }
    status = 'running';
    // The label the visitor tapped, as shown (a stored menu's verbatim one).
    const outputs: ChatOutput[] = [{ type: 'text', text: pressed.label }];
    const messageId = appendMessage('user', nodeId, outputs, choice.id, menuMessageId);
    emitTurn('user', nodeId, 'L0', outputs, { choiceId: choice.id }, undefined, messageId);
    await run(choice.next, controller.signal, `choice "${choice.id}" of "${nodeId}"`, 'press');
  };

  /**
   * The search of a propose step: the pending line, then the results (group line and card, the
   * count line, the item cards, the follow-up) or `none`. The step keeps waiting (a new request
   * re-runs it), except after `none` with `noneNext`; a failed search runs `onError`.
   */
  const proposeAt = async (
    nodeId: string,
    node: ChatProposeNode,
    texts: readonly string[],
    signal: AbortSignal
  ): Promise<void> => {
    const proposer = config.propose;
    if (!proposer) {
      throw new Error(`Chatbot propose step "${nodeId}" needs the engine's propose function`);
    }
    const pendingText = node.pending ? sayLines([node.pending])[0] : undefined;
    const pendingId = appendMessage('bot', nodeId, [
      { type: 'pending', ...(pendingText ? { text: pendingText } : {}) },
    ]);
    let result: ChatProposerResult;
    try {
      result = await proposer({
        source: node.source,
        texts,
        cut: node.cut ?? CHAT_PROPOSE.CUT_DEFAULT,
        max: node.max ?? CHAT_PROPOSE.MAX_DEFAULT,
        signal,
      });
    } catch {
      if (signal.aborted) return;
      removeMessage(pendingId);
      emitTurn('bot', nodeId, node.level, []);
      await run(node.onError ?? recoveryExit, signal, `the search of "${nodeId}"`);
      return;
    }
    if (signal.aborted) return;
    const found = result.items.length > 0;
    const outputs: ChatOutput[] = [];
    if (!found) {
      outputs.push(...textOutputs(node.none));
    } else {
      if (node.groupText && result.group) {
        outputs.push(
          ...textOutputs({
            ...node.groupText,
            params: { ...node.groupText.params, group: result.group.label },
          }),
          { type: 'cards', kind: result.group.card, items: [result.group.item] }
        );
      }
      outputs.push(
        ...textOutputs({
          ...node.results,
          params: { ...node.results.params, count: result.items.length },
        }),
        { type: 'cards', kind: result.card, items: result.items },
        ...textOutputs(node.followUp)
      );
    }
    emitTurn('bot', nodeId, node.level, outputs, undefined, result.cost, pendingId);
    replaceMessage(pendingId, outputs);
    if (!found && node.noneNext !== undefined) {
      await run(node.noneNext, signal, `"none" of "${nodeId}"`);
      return;
    }
    status = 'waiting';
    commit();
  };

  /**
   * Says one of the engine's typed-text replies ({@link CHAT_STAYING_NODES}), and the ones it
   * leads to (`@blocked`, then `@contact`'s offer), without moving the visitor: `currentNodeId`
   * stays (a waiting step keeps waiting, a menu stays the live menu).
   */
  const sayRecovery = async (id: string, signal: AbortSignal): Promise<void> => {
    let next: string | undefined = id;
    while (next !== undefined && !signal.aborted) next = await runNode(next, getNode(next), signal);
    if (signal.aborted) return;
    status = 'waiting';
    commit();
  };

  /**
   * The candidates of a typed message at node `nodeId` (owner 2026-12-08: free text → intent,
   * a button is only pressed): the waiting step itself (`step:<nodeId>`, its `intent`: drilling
   * down inside an intent's flow), the tree's intents whose `when` holds (`intent:<intentId>`),
   * and the framework-reserved intents (`intent:<id>`, their meaning `ai:chatbot.intents.<id>`):
   * `greeting` runs the visitor's welcome step, `faq` (a tree with `knowledge` only) answers
   * from the knowledge base, the others their reply (`contact`: the hand-over's offer).
   */
  const typedCandidates = (
    nodeId: string | null,
    step: ChatPromptNode | ChatProposeNode | null
  ): ChatRouterCandidate[] => {
    const g = guardFacts();
    const candidates: ChatRouterCandidate[] = [];
    if (step !== null && nodeId !== null) {
      candidates.push({ id: `step:${nodeId}`, intent: step.intent, next: nodeId });
    }
    for (const i of tree.intents ?? []) {
      if (!i.when || evaluateCondition(i.when, g)) {
        candidates.push({ id: `intent:${i.id}`, intent: i.intent, next: i.next });
      }
    }
    const reserved = {
      greeting: startNode(),
      goodbye: CHAT_RECOVERY_NODES.GOODBYE,
      thanks: CHAT_RECOVERY_NODES.THANKS,
      isAI: CHAT_RECOVERY_NODES.IS_AI,
      joke: CHAT_RECOVERY_NODES.JOKE,
      contact: CHAT_RECOVERY_NODES.CONTACT_OFFER,
      faq: CHAT_RECOVERY_NODES.FAQ,
    } satisfies Record<(typeof CHAT_RESERVED_INTENTS)[number], string>;
    for (const id of CHAT_RESERVED_INTENTS) {
      if (id === 'faq' && tree.knowledge !== true) continue;
      candidates.push({
        id: `intent:${id}`,
        intent: { key: `ai:chatbot.intents.${id}` },
        next: reserved[id],
      });
    }
    return candidates;
  };

  /**
   * The reserved `faq` intent (`ChatTree.knowledge`): the typing dots, then the bot's knowledge
   * entry matching `text`: its answer verbatim (`rendered`, the only copy); none: the
   * `OUT_OF_SCOPE` reply. The visitor stays at their step. The visitor's turn records the matched
   * entry (`input.route` target `faq:<key>`, the match's confidence); the `FAQ` turn the call's
   * cost. A failed call is thrown like a failed routing.
   */
  const knowledgeAt = async (
    text: string,
    at: string,
    level: ChatLevel,
    outputs: readonly ChatOutput[],
    route: ChatRouting,
    cost: ChatCost | undefined,
    messageId: string,
    signal: AbortSignal
  ): Promise<void> => {
    const faq = config.faq;
    if (!faq) throw new Error("Chatbot knowledge (the faq intent) needs the engine's faq function");
    const pendingId = appendMessage('bot', CHAT_RECOVERY_NODES.FAQ, [{ type: 'pending' }]);
    let result: ChatFaqAnswer;
    try {
      result = await faq({ text, signal });
    } catch (error) {
      if (signal.aborted) return;
      removeMessage(pendingId);
      emitTurn('user', at, level, outputs, { text, route }, cost, messageId);
      status = 'waiting';
      commit();
      throw error;
    }
    if (signal.aborted) return;
    const { match } = result;
    const matched: ChatRouting = match
      ? { target: `faq:${match.key}`, confidence: result.confidence }
      : route;
    emitTurn('user', at, level, outputs, { text, route: matched }, cost, messageId);
    if (!match) {
      removeMessage(pendingId);
      emitTurn('bot', CHAT_RECOVERY_NODES.FAQ, 'L3', [], undefined, result.cost);
      await sayRecovery(CHAT_RECOVERY_NODES.OUT_OF_SCOPE, signal);
      return;
    }
    const answer: ChatOutput[] = [
      { type: 'text', text: { key: CHAT_KNOWLEDGE_TEXT_KEY, rendered: match.answer } },
    ];
    emitTurn('bot', CHAT_RECOVERY_NODES.FAQ, 'L3', answer, undefined, result.cost, pendingId);
    replaceMessage(pendingId, answer);
    status = 'waiting';
    commit();
  };

  /**
   * One typed message, one outcome (the router's): on topic for the waiting step (its own
   * candidate, or one leading back to it) runs the step's action (a prompt's answer then `next`, a
   * propose step's search on the conversation's first description and the latest message); any
   * other candidate runs its `next`, and a router answer that is no candidate runs its engine step
   * (`OUT_OF_SCOPE`, `UNCLEAR`, `ABUSE`, `BLOCKED`; an unknown answer counts as out of scope). An
   * engine reply ({@link CHAT_STAYING_NODES}) is said without moving the visitor; `BLOCKED` also
   * closes typing for the rest of the conversation.
   */
  const type = async (text: string): Promise<void> => {
    const value = text.trim();
    if (value === '') return;
    assertWaiting();
    if (value.length > CHAT_ROUTE.TEXT_MAX) {
      throw new Error(`Typed text exceeds ${CHAT_ROUTE.TEXT_MAX} characters`);
    }
    if (isBlocked())
      throw new Error('Typed text is not allowed right now (blocked)');
    const nodeId = currentNodeId;
    const step = waitingStep();
    if (step === null) {
      if (!typing()) throw new Error('Typed text is not allowed right now');
      typed += 1;
    }
    const router = config.router;
    if (!router) {
      throw new Error(`Chatbot step "${nodeId}" needs the engine's router`);
    }
    const candidates = typedCandidates(nodeId, step);
    const at = nodeId ?? '';
    const signal = controller.signal;
    status = 'running';
    const outputs: ChatOutput[] = [{ type: 'userText', value }];
    const messageId = appendMessage('user', at, outputs);
    let route: ChatRouting;
    let cost: ChatCost | undefined;
    try {
      const result = await router({
        text: value,
        candidates,
        facts: appFacts(),
        conversationId,
        tenant,
        signal,
      });
      route = { target: result.target, confidence: result.confidence };
      cost = result.cost;
    } catch (error) {
      if (signal.aborted) return;
      emitTurn('user', at, 'L0', outputs, { text: value }, undefined, messageId);
      status = 'waiting';
      commit();
      throw error;
    }
    if (signal.aborted) return;
    const target = route.target;
    const level: ChatLevel = cost ? 'L3' : 'L0';
    const winner = candidates.find((c) => c.id === target);

    if (winner && step !== null && nodeId !== null && winner.next === nodeId) {
      if (step.kind === 'prompt') {
        const given: ChatAnswers = { [step.answer]: value };
        answers = { ...answers, [nodeId]: given };
        emitTurn('user', at, level, outputs, { text: value, route, answers: given }, cost, messageId);
        await run(step.next, signal, `the answer to "${nodeId}"`);
        return;
      }
      emitTurn('user', at, level, outputs, { text: value, route }, cost, messageId);
      const before = answers[nodeId]?.first;
      const first = typeof before === 'string' ? before : value;
      answers = { ...answers, [nodeId]: { first, latest: value } };
      await proposeAt(nodeId, step, first === value ? [value] : [first, value], signal);
      return;
    }
    const next =
      winner?.next ??
      (Object.hasOwn(OUTCOME_NODES, target)
        ? OUTCOME_NODES[target]!
        : CHAT_RECOVERY_NODES.OUT_OF_SCOPE);
    if (next === CHAT_RECOVERY_NODES.FAQ) {
      await knowledgeAt(value, at, level, outputs, route, cost, messageId, signal);
      return;
    }
    emitTurn('user', at, level, outputs, { text: value, route }, cost, messageId);
    if (CHAT_STAYING_NODES.has(next)) {
      await sayRecovery(next, signal);
      return;
    }
    await run(next, signal, `typed text routed to "${target}"`, { text: value });
  };

  const rate = (value: ChatRating | null, messageId?: string): void => {
    if (value !== null && !CHAT_RATINGS.includes(value)) {
      throw new Error(`Chatbot rating must be one of ${CHAT_RATINGS.join(', ')} or null`);
    }
    const target =
      messageId === undefined
        ? latestAnswer()
        : (messages.find((message) => message.id === messageId) ?? null);
    if (messageId !== undefined && (!target || !isChatAnswer(target))) {
      throw new Error(`Chatbot message "${messageId}" is not an answer that can be rated`);
    }
    if (!target || target.seq === undefined || target.conversationId === undefined) {
      throw new Error('Chatbot has no answer to rate yet');
    }
    if ((ratings.get(target.id) ?? null) === value) return;
    ratings = new Map(ratings);
    if (value === null) ratings.delete(target.id);
    else ratings.set(target.id, value);
    emitTurn('user', target.nodeId, 'L0', [], {
      rating: value,
      ratedSeq: target.seq,
    });
    commit();
  };

  const rateStored = (value: ChatRating | null, message: ChatMessage): void => {
    if (value !== null && !CHAT_RATINGS.includes(value)) {
      throw new Error(
        `Chatbot rating must be one of ${CHAT_RATINGS.join(', ')} or null`
      );
    }
    if (
      !isChatAnswer(message) ||
      message.seq === undefined ||
      message.conversationId === undefined
    ) {
      throw new Error(
        `Chatbot message "${message.id}" is not an answer that can be rated`
      );
    }
    if (message.conversationId === conversationId) {
      throw new Error(
        `Chatbot message "${message.id}" is of the current conversation: rate it with rate()`
      );
    }
    emitTurn('user', message.nodeId, 'L0', [], {
      rating: value,
      ratedSeq: message.seq,
      ratedConversationId: message.conversationId,
    });
  };

  const snapshot = (): ChatEngineSnapshot | null => {
    if (status !== 'waiting') return null;
    return {
      version: CHAT_SNAPSHOT_VERSION,
      tenantId: tenant.id,
      treeFingerprint,
      conversationId,
      seq,
      status,
      messages,
      currentNodeId,
      answers,
      visited: [...visited],
      typed,
      ratings: Object.fromEntries(ratings),
    };
  };

  /** Takes a conversation's state as the engine's (idle only), status `waiting`; no commit. */
  const load = (
    conversation: ChatConversationState,
    current: string | null
  ): void => {
    if (status !== 'idle') {
      throw new Error(
        `Chatbot can only resume a conversation when idle (status "${status}")`
      );
    }
    conversationId = conversation.conversationId;
    seq = conversation.seq;
    messages = conversation.messages;
    currentNodeId = current;
    answers = conversation.answers;
    visited = new Set(conversation.visited);
    typed = conversation.typed;
    ratings = new Map(Object.entries(conversation.ratings));
    status = 'waiting';
  };

  const restore = (saved: ChatEngineSnapshot): void => {
    if (status !== 'idle') {
      throw new Error(`Chatbot can only restore when idle (status "${status}")`);
    }
    if (saved.version !== CHAT_SNAPSHOT_VERSION) {
      throw new Error(`Chatbot snapshot version ${String(saved.version)} is not supported`);
    }
    if (saved.tenantId !== tenant.id) {
      throw new Error(
        `Chatbot snapshot belongs to tenant "${saved.tenantId}", not "${tenant.id}"`
      );
    }
    if (saved.treeFingerprint !== treeFingerprint) {
      throw new Error('Chatbot snapshot was taken on another version of the tree');
    }
    if (saved.currentNodeId !== null) getNode(saved.currentNodeId);
    load(saved, saved.currentNodeId);
    commit();
  };

  const resume = async (
    conversation: ChatConversationState,
    options?: ChatResumeOptions
  ): Promise<void> => {
    const current =
      conversation.currentNodeId !== null &&
      findNode(conversation.currentNodeId) !== undefined
        ? conversation.currentNodeId
        : null;
    load(conversation, current);
    commit();
    if (!options?.welcome) return;
    const first = startNode();
    status = 'running';
    commit();
    await run(first, controller.signal, 'a welcome step');
  };

  const restart = async (): Promise<void> => {
    controller.abort();
    controller = new AbortController();
    conversationId = createId();
    seq = 0;
    messages = [];
    answers = {};
    visited = new Set<string>();
    typed = 0;
    ratings = new Map<string, ChatRating>();
    currentNodeId = null;
    status = 'idle';
    commit();
    await start();
  };

  const setFacts = (next: ChatFacts): void => {
    facts = next;
    commit();
  };

  return {
    start,
    choose,
    type,
    rate,
    rateStored,
    snapshot,
    restore,
    resume,
    restart,
    setFacts,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
