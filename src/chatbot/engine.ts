// packages/features/ai/src/chatbot/engine.ts

/**
 * @fileoverview Headless chatbot engine
 * @description Runs a decision tree (`ChatTree`) for one conversation: executes nodes,
 * keeps the transcript and answers, routes typed text, and emits one `ChatTurnRecord`
 * per user and bot turn (answer level, outputs, cost) for storage. Channel-neutral:
 * the web widget and a future voice channel render the same outputs.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatActor,
  ChatAnswers,
  ChatAskField,
  ChatChoice,
  ChatCost,
  ChatCsatScore,
  ChatFacts,
  ChatFollowUp,
  ChatLevel,
  ChatMenuNode,
  ChatNode,
  ChatPromptNode,
  ChatOutput,
  ChatText,
  ChatTurnRecord,
} from '@donotdev/core';
import {
  CHAT_CSAT_COMMENT_MAX_LENGTH,
  CHAT_CSAT_POOR_MAX,
  CHAT_CSAT_SCORES,
  CHAT_IMAGE_REF_MAX,
  CHAT_VISITED_FACT_PREFIX,
  handleError,
} from '@donotdev/core';

import { evaluateCondition } from './conditions';
import { CHAT_SNAPSHOT_VERSION } from './types';
import type {
  ChatEngine,
  ChatEngineConfig,
  ChatEngineSnapshot,
  ChatEngineState,
  ChatMessage,
  ChatRouterCandidate,
} from './types';

const DEFAULT_MAX_STEPS = 50;

/**
 * Texts of the follow-ups the engine posts itself (the `ai` namespace, quoted: every channel
 * translates them like tree texts).
 */
const FOLLOW_UP_TEXTS = {
  csatQuestion: { key: 'ai:chatbot.csat.question' },
  csatComment: { key: 'ai:chatbot.csat.commentQuestion' },
  csatThanks: { key: 'ai:chatbot.csat.thanks' },
  csatCommentThanks: { key: 'ai:chatbot.csat.commentThanks' },
  recovery: { key: 'ai:chatbot.recovery.text' },
} as const satisfies Record<string, ChatText>;

/**
 * Ids of the engine's own steps for a jump to a missing node (never tree ids): the polite
 * message with the hand-over reply button (`contactAction`), the hand-over itself, or the
 * message alone (the end).
 */
export const CHAT_RECOVERY_NODES = {
  CONTACT_MENU: '@recovery',
  CONTACT: '@recovery:contact',
  END: '@recovery:end',
} as const;

/** The visitor's pick of a CSAT score, as their message (the reply button's title). */
const csatScoreText = (score: ChatCsatScore): ChatText => ({
  key: `ai:chatbot.csat.scores.${score}`,
});

/** Pragmatic e-mail shape check (one `@`, a dot in the domain, no spaces). */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
 * Text outputs of a node's lines: a line whose `when` is false on `facts` is left out; the
 * condition itself is not part of the output.
 */
function textOutputs(
  text: ChatText | readonly ChatText[] | undefined,
  facts: ChatFacts
): ChatOutput[] {
  return toTexts(text).flatMap(({ when, ...shown }): ChatOutput[] =>
    when && !evaluateCondition(when, facts) ? [] : [{ type: 'text', text: shown }]
  );
}

/**
 * Creates the chatbot engine for one conversation.
 *
 * @param config - Tenant, facts, channel and registries (resolvers, actions, router)
 * @returns The engine. Call `start()` to begin.
 * @throws Error from `choose`/`submit`/`type` on invalid input or when the engine is busy;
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
  let csat: ChatCsatScore | null = null;
  let csatComment: string | null = null;
  let csatStage: ChatEngineState['csatStage'] = 'none';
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

  /** The engine's recovery steps (see {@link CHAT_RECOVERY_NODES}). */
  const contact = config.contactAction;
  const recoveryNodes: Readonly<Record<string, ChatNode>> = {
    [CHAT_RECOVERY_NODES.END]: { kind: 'message', text: FOLLOW_UP_TEXTS.recovery },
    ...(contact
      ? {
          [CHAT_RECOVERY_NODES.CONTACT_MENU]: {
            kind: 'menu',
            text: FOLLOW_UP_TEXTS.recovery,
            choices: [
              { id: 'contact', label: contact.label, next: CHAT_RECOVERY_NODES.CONTACT },
            ],
          },
          [CHAT_RECOVERY_NODES.CONTACT]: { kind: 'action', action: contact.action },
        }
      : {}),
  };

  /** A tree node, or one of the engine's recovery steps; undefined when neither has `id`. */
  const findNode = (id: string): ChatNode | undefined =>
    Object.hasOwn(tree.nodes, id)
      ? tree.nodes[id]
      : Object.hasOwn(recoveryNodes, id)
        ? recoveryNodes[id]
        : undefined;

  /** The current node when it is a `prompt` (its answer is typed), else null. */
  const currentPrompt = (): ChatPromptNode | null => {
    if (currentNodeId === null) return null;
    const node = findNode(currentNodeId);
    return node?.kind === 'prompt' ? node : null;
  };

  /** True when the current node has no continuation (message or action without `next`). */
  const isTerminal = (nodeId: string | null): boolean => {
    if (nodeId === null) return false;
    const node = findNode(nodeId);
    return (
      node !== undefined &&
      ((node.kind === 'message' && node.awaitsTyping !== true) || node.kind === 'action') &&
      node.next === undefined
    );
  };
  const atTerminalNode = (): boolean => isTerminal(currentNodeId);

  const buildState = (): ChatEngineState => {
    const policy = typingPolicy();
    return {
      status,
      messages,
      currentNodeId,
      answers,
      canType:
        status === 'waiting' &&
        (currentPrompt() !== null ||
          (policy !== null && !capReached(policy.ft))),
      typingLimitReached: policy !== null && capReached(policy.ft),
      atEnd: status === 'ended' || (status === 'waiting' && atTerminalNode()),
      csat,
      csatComment,
      csatStage,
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
    followUp?: ChatFollowUp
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
        ...(followUp ? { followUp } : {}),
      },
    ];
    commit();
    return id;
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
    /** The visitor message this turn records: marked `saved` once the turn is. */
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
      ...(actor === 'bot' && isTerminal(nodeId) ? { ended: true as const } : {}),
    };
    const saving = config.onTurn?.(turn);
    if (messageId !== undefined) {
      if (saving instanceof Promise) {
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

  /**
   * Posts the end rating question, once per conversation (`config.csat`): at a real end (a branch
   * ending on text), or before a hand-over action runs. A branch ending on a plain action (open
   * the login sheet, the cart...) ends without it: the visitor leaves for another screen, not the
   * conversation.
   */
  const offerCsat = () => {
    if (!config.csat || csatStage !== 'none' || csat !== null) return;
    csatStage = 'offered';
    appendMessage(
      'bot',
      currentNodeId ?? '',
      [{ type: 'text', text: FOLLOW_UP_TEXTS.csatQuestion }],
      { kind: 'csat' }
    );
  };

  // --- Node execution ------------------------------------------------------

  const visibleChoices = (node: ChatMenuNode): ChatChoice[] => {
    const g = guardFacts();
    return node.choices.filter((c) => !c.when || evaluateCondition(c.when, g));
  };

  /**
   * The choices the visitor was shown for the waiting menu `nodeId` (its latest bot message):
   * a reply is checked against them, not against the live facts. Facts move while the menu
   * waits (a product added to the cart from a result card turns `cartCount` positive), and a
   * shown reply must still work (owner 2026-12-01: "Un autre profil" did nothing once a result
   * was added to the cart).
   */
  const shownChoiceIds = (nodeId: string): readonly string[] => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i]!;
      if (message.actor !== 'bot' || message.nodeId !== nodeId) continue;
      const shown = message.outputs.find((output) => output.type === 'choices');
      return shown && shown.type === 'choices' ? shown.choices.map((c) => c.id) : [];
    }
    return [];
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
   * Where a jump to a missing node lands, never a crash: (a) the tree's typed-text fallback
   * node, when it exists, is not the missing one and was not used yet in this run (no loop);
   * (b) else, with a hand-over to a person (`contactAction`), a short polite message with one
   * reply button to it; (c) else the message alone, then the end (restart stays available).
   */
  const recoveryOf = (missing: string, fallbackUsed: boolean): string => {
    const fallback = tree.freeText?.fallback;
    if (
      !fallbackUsed &&
      fallback !== undefined &&
      fallback !== missing &&
      Object.hasOwn(tree.nodes, fallback)
    ) {
      return fallback;
    }
    return contact ? CHAT_RECOVERY_NODES.CONTACT_MENU : CHAT_RECOVERY_NODES.END;
  };

  /** Runs one node. Returns the next node id, or undefined to stop the chain. */
  const runNode = async (
    id: string,
    node: ChatNode,
    signal: AbortSignal
  ): Promise<string | undefined> => {
    const level: ChatLevel = node.level ?? 'L0';
    visited.add(id);

    switch (node.kind) {
      case 'message': {
        const outputs = textOutputs(node.text, guardFacts());
        appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs);
        return node.next;
      }

      case 'menu': {
        const visible = visibleChoices(node);
        const outputs = textOutputs(node.text, guardFacts());
        if (visible.length > 0) {
          outputs.push({
            type: 'choices',
            nodeId: id,
            choices: visible.map((c) => ({ id: c.id, label: c.label })),
          });
        }
        appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs);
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
          ...textOutputs(node.text, guardFacts()),
          {
            type: 'action',
            action: node.action,
            ...(node.payload ? { payload: node.payload } : {}),
          },
        ];
        appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs);
        // A hand-over leaves the chat: the rating waits for the visitor when they come back.
        if (config.handoffActions?.includes(node.action)) offerCsat();
        await handler(node.payload, {
          nodeId: id,
          facts: appFacts(),
          conversationId,
          channel,
        });
        return signal.aborted ? undefined : node.next;
      }

      case 'ask': {
        const outputs: ChatOutput[] = [
          ...textOutputs(node.text, guardFacts()),
          { type: 'form', nodeId: id, fields: node.fields, submit: node.submit },
        ];
        appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs);
        status = 'waiting';
        commit();
        return undefined;
      }

      case 'prompt': {
        const outputs = textOutputs(node.text, guardFacts());
        appendMessage('bot', id, outputs);
        emitTurn('bot', id, level, outputs);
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
        const pendingId = appendMessage('bot', id, [
          { type: 'pending', ...(node.pending ? { text: node.pending } : {}) },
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
          return node.onError;
        }
        if (signal.aborted) return undefined;
        emitTurn(
          'bot',
          id,
          result.level ?? level,
          result.outputs,
          undefined,
          result.cost
        );
        replaceMessage(pendingId, result.outputs);
        return result.next ?? node.next;
      }
    }
  };

  /**
   * Runs the chain from `startId` until a node waits or the chain ends. A jump to a missing node
   * takes the recovery exit (`recoveryOf`). `from` says where the first jump came from (logs).
   */
  const run = async (
    startId: string,
    signal: AbortSignal,
    from: string
  ): Promise<void> => {
    try {
      let nextId: string | undefined = startId;
      let origin = from;
      let hops = 0;
      let fallbackUsed = false;
      while (nextId !== undefined) {
        hops += 1;
        if (hops > maxSteps) {
          throw new Error(
            `Chatbot tree loop: more than ${maxSteps} nodes in one run (at node "${nextId}")`
          );
        }
        if (findNode(nextId) === undefined) {
          reportMissing(nextId, origin);
          const exit = recoveryOf(nextId, fallbackUsed);
          if (exit === tree.freeText?.fallback) fallbackUsed = true;
          nextId = exit;
        }
        const id: string = nextId;
        const node = getNode(id);
        currentNodeId = id;
        nextId = await runNode(id, node, signal);
        origin = `next of "${id}"`;
        if (signal.aborted) return;
      }
      if (status === 'running') {
        status = typing() ? 'waiting' : 'ended';
        commit();
      }
      if (status === 'ended' || (status === 'waiting' && atTerminalNode())) {
        const last = currentNodeId === null ? undefined : findNode(currentNodeId);
        if (last?.kind !== 'action') offerCsat();
      }
    } catch (error) {
      if (signal.aborted) return;
      status = 'ended';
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

  const validateAnswers = (
    nodeId: string,
    fields: readonly ChatAskField[],
    given: ChatAnswers
  ): ChatAnswers => {
    const where = `Ask node "${nodeId}"`;
    const known = new Set(fields.map((f) => f.id));
    for (const key of Object.keys(given)) {
      if (!known.has(key)) throw new Error(`${where}: unknown field "${key}"`);
    }
    const clean: Record<string, string | readonly string[]> = {};
    for (const field of fields) {
      const value = given[field.id];
      const empty =
        value === undefined ||
        (typeof value === 'string' && value.trim() === '') ||
        (typeof value !== 'string' && value.length === 0);
      if (empty) {
        if (field.required) {
          throw new Error(`${where}: field "${field.id}" is required`);
        }
        continue;
      }
      if (field.kind === 'text') {
        if (typeof value !== 'string') {
          throw new Error(`${where}: field "${field.id}" must be a string`);
        }
        const text = value.trim();
        if (text.length > field.maxLength) {
          throw new Error(
            `${where}: field "${field.id}" exceeds ${field.maxLength} characters`
          );
        }
        if (field.format === 'email' && !EMAIL_RE.test(text)) {
          throw new Error(`${where}: field "${field.id}" must be an e-mail address`);
        }
        clean[field.id] = text;
        continue;
      }
      if (field.kind === 'image') {
        if (typeof value !== 'string' || value.length > CHAT_IMAGE_REF_MAX) {
          throw new Error(
            `${where}: field "${field.id}" must be an image reference of at most ${CHAT_IMAGE_REF_MAX} characters`
          );
        }
        clean[field.id] = value;
        continue;
      }
      const allowed = new Set(field.options.map((o) => o.value));
      if (field.kind === 'single') {
        if (typeof value !== 'string' || !allowed.has(value)) {
          throw new Error(
            `${where}: field "${field.id}" must be one of its options`
          );
        }
        clean[field.id] = value;
      } else {
        if (typeof value === 'string' || !value.every((v) => allowed.has(v))) {
          throw new Error(
            `${where}: field "${field.id}" must be an array of its options`
          );
        }
        clean[field.id] = [...value];
      }
    }
    return clean;
  };

  // --- Public API ----------------------------------------------------------

  const start = async (at?: string): Promise<void> => {
    if (status !== 'idle') {
      throw new Error(`Chatbot already started (status "${status}")`);
    }
    let first: string;
    if (at === undefined) {
      const g = guardFacts();
      const root = tree.roots.find((r) => !r.when || evaluateCondition(r.when, g));
      if (!root) throw new Error('Chatbot tree has no root matching the facts');
      first = root.node;
    } else {
      first = at;
    }
    status = 'running';
    commit();
    await run(
      first,
      controller.signal,
      at === undefined ? 'a start point' : 'the entry node the app passed'
    );
  };

  const choose = async (choiceId: string): Promise<void> => {
    assertWaiting();
    const node = currentNode();
    const nodeId = currentNodeId;
    if (node.kind !== 'menu' || nodeId === null) {
      throw new Error(`Chatbot is not waiting on a menu (node "${nodeId}")`);
    }
    const choice = shownChoiceIds(nodeId).includes(choiceId)
      ? node.choices.find((c) => c.id === choiceId)
      : undefined;
    if (!choice) {
      throw new Error(
        `Choice "${choiceId}" is not available in menu "${nodeId}"`
      );
    }
    status = 'running';
    const outputs: ChatOutput[] = [{ type: 'text', text: choice.label }];
    const messageId = appendMessage('user', nodeId, outputs);
    emitTurn('user', nodeId, 'L0', outputs, { choiceId: choice.id }, undefined, messageId);
    await run(choice.next, controller.signal, `choice "${choice.id}" of "${nodeId}"`);
  };

  const submit = async (given: ChatAnswers): Promise<void> => {
    assertWaiting();
    const node = currentNode();
    const nodeId = currentNodeId;
    if (node.kind !== 'ask' || nodeId === null) {
      throw new Error(`Chatbot is not waiting on an ask node (node "${nodeId}")`);
    }
    const clean = validateAnswers(nodeId, node.fields, given);
    status = 'running';
    answers = { ...answers, [nodeId]: clean };
    const messageId = appendMessage('user', nodeId, []);
    emitTurn('user', nodeId, 'L0', [], { answers: clean }, undefined, messageId);
    await run(node.next, controller.signal, `the form of "${nodeId}"`);
  };

  /** The typed message answers the waiting prompt: stored as its answer, never routed. */
  const answerPrompt = async (
    nodeId: string,
    node: ChatPromptNode,
    value: string
  ): Promise<void> => {
    if (value.length > node.maxLength) {
      throw new Error(
        `Prompt node "${nodeId}": answer exceeds ${node.maxLength} characters`
      );
    }
    status = 'running';
    const given: ChatAnswers = { [node.answer]: value };
    answers = { ...answers, [nodeId]: given };
    const outputs: ChatOutput[] = [{ type: 'userText', value }];
    const messageId = appendMessage('user', nodeId, outputs);
    emitTurn(
      'user',
      nodeId,
      'L0',
      outputs,
      { text: value, answers: given },
      undefined,
      messageId
    );
    await run(node.next, controller.signal, `the answer to "${nodeId}"`);
  };

  const type = async (text: string): Promise<void> => {
    const value = text.trim();
    if (value === '') return;
    assertWaiting();
    const prompt = currentPrompt();
    if (prompt !== null && currentNodeId !== null) {
      await answerPrompt(currentNodeId, prompt, value);
      return;
    }
    const policy = typing();
    if (!policy) throw new Error('Typed text is not allowed right now');
    const { ft, router } = policy;
    if (value.length > ft.maxLength) {
      throw new Error(`Typed text exceeds ${ft.maxLength} characters`);
    }
    typed += 1;
    const nodeId = currentNodeId ?? '';
    const signal = controller.signal;

    const g = guardFacts();
    const candidates: ChatRouterCandidate[] = [];
    const node = currentNodeId === null ? undefined : currentNode();
    if (node?.kind === 'menu') {
      // The replies the visitor was shown (see shownChoiceIds), not a live re-evaluation.
      const shown = shownChoiceIds(nodeId);
      for (const c of node.choices.filter((choice) => shown.includes(choice.id))) {
        candidates.push({
          id: `choice:${nodeId}:${c.id}`,
          intent: c.intent ?? c.label,
          next: c.next,
        });
      }
    }
    for (const i of tree.intents ?? []) {
      if (!i.when || evaluateCondition(i.when, g)) {
        candidates.push({ id: `intent:${i.id}`, intent: i.intent, next: i.next });
      }
    }

    status = 'running';
    const outputs: ChatOutput[] = [{ type: 'userText', value }];
    const messageId = appendMessage('user', nodeId, outputs);

    let target: string | null;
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
      target = result.target;
      cost = result.cost;
    } catch (error) {
      if (signal.aborted) return;
      emitTurn('user', nodeId, 'L0', outputs, { text: value }, undefined, messageId);
      status = 'waiting';
      commit();
      throw error;
    }
    if (signal.aborted) return;

    emitTurn(
      'user',
      nodeId,
      cost ? 'L3' : 'L0',
      outputs,
      { text: value },
      cost,
      messageId
    );
    const winner = candidates.find((c) => c.id === target);
    await run(
      winner ? winner.next : ft.fallback,
      signal,
      winner ? `typed text routed to "${winner.id}"` : 'the typed-text fallback'
    );
  };

  /** Posts the end rating's thanks (for the comment, or for the score alone): the rating is done. */
  const thankCsat = (nodeId: string, commented: boolean) => {
    csatStage = 'done';
    appendMessage(
      'bot',
      nodeId,
      [
        {
          type: 'text',
          text: commented
            ? FOLLOW_UP_TEXTS.csatCommentThanks
            : FOLLOW_UP_TEXTS.csatThanks,
        },
      ],
      { kind: 'thanks' }
    );
  };

  const rateConversation = (score: ChatCsatScore, comment?: string): void => {
    if (status === 'idle' || currentNodeId === null) {
      throw new Error('Chatbot is not started');
    }
    if (!CHAT_CSAT_SCORES.includes(score)) {
      throw new Error(`Chatbot CSAT score must be one of ${CHAT_CSAT_SCORES.join(', ')}`);
    }
    const text = comment?.trim() || null;
    if (text !== null && text.length > CHAT_CSAT_COMMENT_MAX_LENGTH) {
      throw new Error(
        `Chatbot CSAT comment must be at most ${CHAT_CSAT_COMMENT_MAX_LENGTH} characters`
      );
    }
    const nodeId = currentNodeId;
    if (csat === null) {
      csat = score;
      const outputs: ChatOutput[] = [{ type: 'text', text: csatScoreText(score) }];
      const replyId = appendMessage('user', nodeId, outputs);
      emitTurn('user', nodeId, 'L0', outputs, { csat: { score } }, undefined, replyId);
      if (text === null) {
        if (score > CHAT_CSAT_POOR_MAX) {
          thankCsat(nodeId, false);
          return;
        }
        csatStage = 'comment';
        appendMessage(
          'bot',
          nodeId,
          [{ type: 'text', text: FOLLOW_UP_TEXTS.csatComment }],
          { kind: 'csatComment' }
        );
        return;
      }
    } else if (csatStage !== 'comment' || score !== csat || text === null) {
      throw new Error('Chatbot conversation is already rated');
    }
    csatComment = text;
    const outputs: ChatOutput[] = [{ type: 'userText', value: text }];
    const replyId = appendMessage('user', nodeId, outputs);
    emitTurn(
      'user',
      nodeId,
      'L0',
      outputs,
      { csat: { score, comment: text } },
      undefined,
      replyId
    );
    thankCsat(nodeId, true);
  };

  const skipCsatComment = (): void => {
    if (csatStage !== 'comment' || currentNodeId === null) {
      throw new Error('Chatbot is not asking for a rating comment');
    }
    thankCsat(currentNodeId, false);
  };

  const snapshot = (): ChatEngineSnapshot | null => {
    if (status !== 'waiting' && status !== 'ended') return null;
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
      csat,
      ...(csatComment ? { csatComment } : {}),
      csatStage,
    };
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
    conversationId = saved.conversationId;
    seq = saved.seq;
    messages = saved.messages;
    currentNodeId = saved.currentNodeId;
    answers = saved.answers;
    visited = new Set(saved.visited);
    typed = saved.typed;
    csat = saved.csat;
    csatComment = saved.csatComment ?? null;
    csatStage = saved.csatStage;
    status = saved.status;
    commit();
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
    csat = null;
    csatComment = null;
    csatStage = 'none';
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
    submit,
    type,
    rateConversation,
    skipCsatComment,
    snapshot,
    restore,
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
