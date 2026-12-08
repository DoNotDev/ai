// packages/features/ai/src/chatbot/history.ts

/**
 * @fileoverview Stored conversations: redrawn and rebuilt from their turns
 * @description A signed-in visitor's conversations live on the server only (owner 2026-12-07):
 * their turns are read under the database's owner rule (`readChatConversation`). The latest
 * conversation is rebuilt and continues ({@link chatConversationFromTurns}, `engine.resume`); a
 * past one opened from History is redrawn read-only ({@link chatMessagesFromTurns}). Texts show
 * verbatim, as the visitor saw them (stored with each turn: {@link renderChatOutputs}; read by
 * {@link storedChatOutputs}). The History list shows summaries (`ChatConversationSummary`,
 * one view row per conversation). Pure, no storage.
 *
 * @version 0.2.0
 * @since 0.3.5
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatAnswers,
  ChatMessage,
  ChatNode,
  ChatOutput,
  ChatOutputText,
  ChatRating,
  ChatText,
  ChatTree,
  ChatTurnRecord,
} from '@donotdev/core';

import { CHAT_STAYING_NODES } from './engine';
import type { ChatConversationState } from './types';

/** The fields of a stored turn a conversation needs (what a signed-in visitor may read). */
export interface ChatHistoryTurn {
  conversationId: string;
  seq: number;
  /** ISO instant. */
  at: string;
  actor: 'user' | 'bot';
  nodeId: string;
  input?: ChatTurnRecord['input'];
  outputs?: readonly ChatOutput[];
}

/** Id prefix of messages redrawn from stored turns: `turn:<conversationId>:<seq>`. */
export const CHAT_TURN_ID_PREFIX = 'turn:';

/** Text shown for a stored text without its verbatim (`ChatOutputText.rendered`). */
export const CHAT_HISTORY_UNAVAILABLE: ChatText = {
  key: 'ai:chatbot.history.unavailable',
};

/** Outputs with each displayed text (a line, an error, the pending line, a reply label) mapped. */
function mapOutputTexts(
  outputs: readonly ChatOutput[],
  map: (text: ChatOutputText) => ChatOutputText
): ChatOutput[] {
  return outputs.map((output): ChatOutput => {
    switch (output.type) {
      case 'text':
      case 'error':
        return { ...output, text: map(output.text) };
      case 'pending':
        return output.text ? { ...output, text: map(output.text) } : output;
      case 'choices':
        return {
          ...output,
          choices: output.choices.map((choice) => ({ ...choice, label: map(choice.label) })),
        };
      case 'cards':
      case 'userText':
      case 'action':
        return output;
    }
  });
}

/**
 * A turn's outputs as stored: each displayed text with its verbatim (`rendered`), as the visitor
 * sees it now (a text that already has one, a reply of a stored menu, keeps it).
 *
 * @param outputs - The turn's outputs
 * @param translate - The visitor's translation, with that moment's live values
 * @returns The outputs to store
 */
export function renderChatOutputs(
  outputs: readonly ChatOutput[],
  translate: (text: ChatOutputText) => string
): ChatOutput[] {
  return mapOutputTexts(outputs, (text) => ({ ...text, rendered: translate(text) }));
}

/**
 * A stored turn's outputs as read: each displayed text shows its verbatim (`rendered`); one
 * without it (stored before 2026-12-08) shows {@link CHAT_HISTORY_UNAVAILABLE}.
 *
 * @param outputs - Stored outputs
 * @returns The outputs to show
 */
export function storedChatOutputs(outputs: readonly ChatOutput[]): ChatOutput[] {
  return mapOutputTexts(outputs, (text) =>
    typeof text.rendered === 'string' ? text : CHAT_HISTORY_UNAVAILABLE
  );
}

/** Turns in conversation order: time, then conversation, then `seq`. */
const inOrder = (turns: readonly ChatHistoryTurn[]): ChatHistoryTurn[] =>
  [...turns].sort(
    (a, b) =>
      a.at.localeCompare(b.at) || a.conversationId.localeCompare(b.conversationId) || a.seq - b.seq
  );

/** The message id of a stored turn. */
const turnMessageId = (conversationId: string, seq: number): string =>
  `${CHAT_TURN_ID_PREFIX}${conversationId}:${seq}`;

/**
 * Redraws stored turns as transcript messages (pure): each bot turn as a bot message (its texts
 * as read, verbatim: {@link storedChatOutputs}; menus and cards), each
 * menu pick as a pick (`choiceId`: the reply shows marked, no bubble), each typed text as the
 * visitor's bubble (`saved`). Former end ratings draw nothing; a rating draws nothing either: the
 * rated answer carries it (`rating`, the latest one; a cleared rating none). A turn with nothing
 * to show is left out. Ids are stable (`turn:<conversation>:<seq>`); times, `seq` and
 * `conversationId` are the turns' (an answer can be rated again). Oldest first.
 *
 * @param turns - Stored turns of one conversation (any order), as read
 * @returns Messages (e.g. a past conversation the widget's History shows read-only)
 *
 * @example
 * ```ts
 * const turns = await readChatConversation('shop', userId, conversationId);
 * const messages = chatMessagesFromTurns(turns);
 * ```
 */
export function chatMessagesFromTurns(turns: readonly ChatHistoryTurn[]): ChatMessage[] {
  const sorted = inOrder(turns);
  /** Latest rating of each rated answer: `<conversation>:<seq>` → rating (null: cleared). */
  const rated = new Map<string, ChatRating | null>();
  for (const turn of sorted) {
    const input = turn.input;
    if (turn.actor !== 'user' || input?.ratedSeq === undefined) continue;
    rated.set(
      `${input.ratedConversationId ?? turn.conversationId}:${input.ratedSeq}`,
      input.rating ?? null
    );
  }
  return sorted.flatMap((turn): ChatMessage[] => {
    const base = {
      id: turnMessageId(turn.conversationId, turn.seq),
      actor: turn.actor,
      nodeId: turn.nodeId,
      at: turn.at,
      seq: turn.seq,
      conversationId: turn.conversationId,
    };
    if (turn.actor === 'bot') {
      // Dots and actions show nothing.
      const outputs = (turn.outputs ?? []).filter(
        (output) => output.type !== 'pending' && output.type !== 'action'
      );
      const rating = rated.get(`${turn.conversationId}:${turn.seq}`) ?? null;
      if (outputs.length === 0) return [];
      return [rating === null ? { ...base, outputs } : { ...base, outputs, rating }];
    }
    const input = turn.input;
    if (input?.choiceId !== undefined) {
      return [
        {
          ...base,
          outputs: turn.outputs ?? [],
          choiceId: input.choiceId,
          saved: true,
        },
      ];
    }
    if (typeof input?.text === 'string') {
      return [
        {
          ...base,
          outputs: [{ type: 'userText', value: input.text }],
          saved: true,
        },
      ];
    }
    return [];
  });
}

/**
 * Rebuilds a conversation from its stored turns (pure), for `engine.resume`: the messages
 * ({@link chatMessagesFromTurns}; ratings move to `ratings`), the same `conversationId`, `seq` =
 * the highest stored (the next turn continues after it), the current step (the node of the
 * latest bot turn, the engine's typed-text replies aside, `CHAT_STAYING_NODES`: they never
 * move the visitor), the answers (a prompt's from its answer turn; a propose step's first and
 * latest descriptions, a typed text at the step that the step itself answered), the visited
 * nodes (every bot turn's), the typed count (typed texts outside a prompt or propose step of
 * `tree`) and the ratings (the latest per rated answer of this conversation).
 *
 * @param turns - Stored turns of ONE conversation (any order)
 * @param tree - The tree the conversation continues on (node kinds)
 * @returns The conversation, for `engine.resume`
 * @throws {Error} With no turn, or turns of more than one conversation
 *
 * @example
 * ```ts
 * const turns = await readChatConversation('shop', userId, latest.conversationId);
 * await engine.resume(chatConversationFromTurns(turns, tenant.tree));
 * ```
 */
export function chatConversationFromTurns(
  turns: readonly ChatHistoryTurn[],
  tree: ChatTree
): ChatConversationState {
  const conversationId = turns[0]?.conversationId;
  if (conversationId === undefined) {
    throw new Error('chatConversationFromTurns: no turn');
  }
  if (turns.some((turn) => turn.conversationId !== conversationId)) {
    throw new Error('chatConversationFromTurns: turns of more than one conversation');
  }
  const sorted = [...turns].sort((a, b) => a.seq - b.seq);
  const kindOf = (nodeId: string): ChatNode['kind'] | undefined =>
    Object.hasOwn(tree.nodes, nodeId) ? tree.nodes[nodeId]?.kind : undefined;
  let currentNodeId: string | null = null;
  const visited = new Set<string>();
  const answers: Record<string, ChatAnswers> = {};
  let typed = 0;
  sorted.forEach((turn, index) => {
    if (turn.actor === 'bot') {
      visited.add(turn.nodeId);
      if (!CHAT_STAYING_NODES.has(turn.nodeId)) currentNodeId = turn.nodeId;
      return;
    }
    const input = turn.input;
    if (typeof input?.text !== 'string') return;
    const kind = kindOf(turn.nodeId);
    if (kind !== 'prompt' && kind !== 'propose') {
      typed += 1;
      return;
    }
    if (kind === 'prompt') {
      if (input.answers) answers[turn.nodeId] = input.answers;
      return;
    }
    // A propose step's description: the step answered it (its next bot turn is the step's).
    const answer = sorted.slice(index + 1).find((next) => next.actor === 'bot');
    if (answer?.nodeId !== turn.nodeId) return;
    const before = answers[turn.nodeId]?.first;
    answers[turn.nodeId] = {
      first: typeof before === 'string' ? before : input.text,
      latest: input.text,
    };
  });
  const ratings: Record<string, ChatRating> = {};
  const messages = chatMessagesFromTurns(sorted).map(({ rating, ...message }) => {
    if (rating !== undefined) ratings[message.id] = rating;
    return message;
  });
  return {
    conversationId,
    seq: Math.max(0, ...sorted.map((turn) => turn.seq)),
    messages,
    currentNodeId,
    answers,
    visited: [...visited],
    typed,
    ratings,
  };
}
