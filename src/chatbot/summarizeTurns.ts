// packages/features/ai/src/chatbot/summarizeTurns.ts

/**
 * @fileoverview Chatbot turn analytics
 * @description Pure summary of stored turn records (`ChatTurnRecord`, any number of
 * conversations) for an operator dashboard: answer levels and cost, most visited nodes,
 * typed messages the router could not place, actions run, human handoffs and the visitors' 👍 / 👎
 * ratings of the answers (overall and per step).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ChatLevel, ChatTurnRecord } from '@donotdev/core';
import { CHAT_LEVELS } from '@donotdev/core';

import { CHAT_RECOVERY_NODES } from './engine';

/** The latest rating of one rated answer. */
export interface ChatLatestRating {
  /** Conversation of the rated answer. */
  conversationId: string;
  /** Node of the rated answer. */
  nodeId: string;
  /** `null`: the rating was cleared. */
  rating: 'up' | 'down' | null;
}

/**
 * The latest rating of each rated answer (pure), keyed `<conversation>:<seq>` of the rated bot
 * turn: a rating turn names its own conversation's answer, or a past one's opened from History
 * (`input.ratedConversationId`).
 * Later turns win (by time, then seq).
 *
 * @param turns - Turns of any conversations (others are ignored)
 * @returns Rated answer → its latest rating
 */
export function latestChatRatings(
  turns: readonly Pick<ChatTurnRecord, 'conversationId' | 'seq' | 'at' | 'actor' | 'nodeId' | 'input'>[]
): Map<string, ChatLatestRating> {
  const latest = new Map<string, ChatLatestRating>();
  const rated = turns
    .filter((turn) => turn.actor === 'user' && turn.input?.ratedSeq !== undefined)
    .sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);
  for (const turn of rated) {
    const conversationId = turn.input?.ratedConversationId ?? turn.conversationId;
    latest.set(`${conversationId}:${turn.input?.ratedSeq}`, {
      conversationId,
      nodeId: turn.nodeId,
      rating: turn.input?.rating ?? null,
    });
  }
  return latest;
}

/** The fields of a turn record the summary reads. */
export type ChatTurnInput = Pick<
  ChatTurnRecord,
  | 'conversationId'
  | 'seq'
  | 'at'
  | 'actor'
  | 'nodeId'
  | 'level'
  | 'input'
  | 'outputs'
  | 'cost'
>;

/** Options of {@link summarizeChatTurns}. */
export interface ChatTurnsSummaryOptions {
  /** Actions that hand the visitor to a human (e.g. an e-mail or live-chat action). */
  handoffActions?: readonly string[];
  /** Most unmatched texts listed, newest first. Default 50. */
  unmatchedLimit?: number;
}

/**
 * A typed message the bot had no answer for: answered by its out-of-scope or unclear step
 * (`CHAT_RECOVERY_NODES.OUT_OF_SCOPE`, `UNCLEAR`).
 */
export interface ChatUnmatchedText {
  conversationId: string;
  /** ISO timestamp of the typed turn. */
  at: string;
  text: string;
}

/** What {@link summarizeChatTurns} returns. Lists are sorted by count, highest first. */
export interface ChatTurnsSummary {
  conversations: number;
  turns: number;
  /** Bot turns per answer level. */
  botTurnsByLevel: Record<ChatLevel, number>;
  /** Turns that carry a model cost. */
  modelCalls: number;
  /** Sum of the turns' `cost.usd`. */
  costUsd: number;
  /**
   * Bot turns per node, with the 👍 (`up`) / 👎 (`down`) ratings of that node's answers (the
   * latest rating of each rated answer).
   */
  nodes: ChatStepCount[];
  /**
   * Typed messages; `unmatched` ones had no answer (answered by `CHAT_RECOVERY_NODES.OUT_OF_SCOPE`
   * or `UNCLEAR`).
   */
  typed: {
    total: number;
    unmatched: number;
    unmatchedTexts: ChatUnmatchedText[];
  };
  /** Actions run by bot turns. */
  actions: { action: string; count: number }[];
  /** Conversations that ran at least one of `handoffActions`. */
  handoffConversations: number;
  /**
   * Ratings of the answers (`engine.rate`): the latest rating of each rated answer (a cleared
   * one counts nowhere). The former end rating (`input.csat`) is not counted.
   */
  ratings: { up: number; down: number };
}

/** How often a step ran, and the ratings of its answers. */
export interface ChatStepCount {
  nodeId: string;
  count: number;
  /** Answers of the step rated 👍. */
  up: number;
  /** Answers of the step rated 👎. */
  down: number;
}

const DEFAULT_UNMATCHED_LIMIT = 50;

/** The engine steps that answer a typed message the bot had no answer for. */
const UNMATCHED_NODES: ReadonlySet<string> = new Set([
  CHAT_RECOVERY_NODES.OUT_OF_SCOPE,
  CHAT_RECOVERY_NODES.UNCLEAR,
]);

const byCount = (a: { count: number }, b: { count: number }) => b.count - a.count;

const increment = (counts: Map<string, number>, name: string) =>
  counts.set(name, (counts.get(name) ?? 0) + 1);

/**
 * Summarises stored chatbot turns for an operator dashboard. Pure; order of `turns` does not
 * matter (they are grouped by conversation and ordered by `seq`).
 *
 * @param turns - Turn records of any number of conversations
 * @param options - Handoff actions, unmatched list size
 * @returns Counts, cost, unmatched typed texts, actions, handoffs and the ratings
 *
 * @example
 * ```ts
 * const summary = summarizeChatTurns(rows, { handoffActions: ['contactSupport'] });
 * summary.ratings.down; // answers rated 👎
 * summary.typed.unmatchedTexts; // what visitors asked that the tree does not cover
 * ```
 */
export function summarizeChatTurns(
  turns: readonly ChatTurnInput[],
  options: ChatTurnsSummaryOptions = {}
): ChatTurnsSummary {
  const handoff = new Set(options.handoffActions ?? []);
  const unmatchedLimit = options.unmatchedLimit ?? DEFAULT_UNMATCHED_LIMIT;

  const byConversation = new Map<string, ChatTurnInput[]>();
  for (const turn of turns) {
    const list = byConversation.get(turn.conversationId);
    if (list) list.push(turn);
    else byConversation.set(turn.conversationId, [turn]);
  }

  const botTurnsByLevel = Object.fromEntries(
    Object.values(CHAT_LEVELS).map((level) => [level, 0])
  ) as Record<ChatLevel, number>;
  const nodes = new Map<string, number>();
  const actions = new Map<string, number>();
  const unmatchedTexts: ChatUnmatchedText[] = [];
  let modelCalls = 0;
  let costUsd = 0;
  let typedTotal = 0;
  let handoffConversations = 0;
  /** Ratings per node: node id → counts. */
  const rated = new Map<string, { up: number; down: number }>();
  const ratings = { up: 0, down: 0 };
  /**
   * Rating turns of every conversation: an answer may be rated from a later conversation's
   * History (`input.ratedConversationId`), so the latest rating per answer is taken across
   * conversations.
   */
  const ratingTurns: ChatTurnInput[] = [];

  for (const list of byConversation.values()) {
    list.sort((a, b) => a.seq - b.seq);
    let handedOff = false;

    for (const [index, turn] of list.entries()) {
      if (turn.cost) {
        modelCalls += 1;
        costUsd += turn.cost.usd;
      }
      if (turn.actor === 'bot') {
        botTurnsByLevel[turn.level] += 1;
        increment(nodes, turn.nodeId);
        for (const output of turn.outputs ?? []) {
          if (output.type !== 'action') continue;
          increment(actions, output.action);
          if (handoff.has(output.action)) handedOff = true;
        }
        continue;
      }
      if (turn.input?.csat) continue;
      if (turn.input?.ratedSeq !== undefined) {
        ratingTurns.push(turn);
        continue;
      }
      const text = turn.input?.text;
      if (text === undefined) continue;
      typedTotal += 1;
      const answer = list.slice(index + 1).find((next) => next.actor === 'bot');
      if (answer !== undefined && UNMATCHED_NODES.has(answer.nodeId)) {
        unmatchedTexts.push({ conversationId: turn.conversationId, at: turn.at, text });
      }
    }

    if (handedOff) handoffConversations += 1;
  }

  for (const { nodeId, rating } of latestChatRatings(ratingTurns).values()) {
    if (rating === null) continue;
    ratings[rating] += 1;
    const counts = rated.get(nodeId) ?? { up: 0, down: 0 };
    counts[rating] += 1;
    rated.set(nodeId, counts);
  }

  unmatchedTexts.sort((a, b) => b.at.localeCompare(a.at));

  return {
    conversations: byConversation.size,
    turns: turns.length,
    botTurnsByLevel,
    modelCalls,
    costUsd,
    nodes: [...nodes]
      .map(([nodeId, count]) => ({
        nodeId,
        count,
        up: rated.get(nodeId)?.up ?? 0,
        down: rated.get(nodeId)?.down ?? 0,
      }))
      .sort(byCount),
    typed: {
      total: typedTotal,
      unmatched: unmatchedTexts.length,
      unmatchedTexts: unmatchedTexts.slice(0, unmatchedLimit),
    },
    actions: [...actions].map(([action, count]) => ({ action, count })).sort(byCount),
    handoffConversations,
    ratings,
  };
}

// =============================================================================
// Per tree version
// =============================================================================

/** A turn with the published tree version that produced it (`ChatTurnRecord.treeVersion`). */
export type ChatVersionedTurnInput = ChatTurnInput &
  Pick<ChatTurnRecord, 'treeVersion'>;

/**
 * How often a step ran and the ratings of its answers, in one tree version (`null`: a
 * code-defined tree, no version).
 */
export interface ChatVersionedStepCount extends ChatStepCount {
  version: number | null;
}

/**
 * The per-step counts and ratings (`summarizeChatTurns` `nodes`) of each tree version apart: a step edited
 * and republished is never mixed with its former text. Newest version first (turns without a
 * version last), then the summary's own order.
 *
 * @param turns - Turns of the period
 * @param options - Same options as the overall summary
 * @returns Step counts and ratings per version
 */
export function summarizeChatStepsByVersion(
  turns: readonly ChatVersionedTurnInput[],
  options: ChatTurnsSummaryOptions = {}
): ChatVersionedStepCount[] {
  const byVersion = new Map<number | null, ChatVersionedTurnInput[]>();
  for (const turn of turns) {
    const version = turn.treeVersion ?? null;
    const list = byVersion.get(version);
    if (list) list.push(turn);
    else byVersion.set(version, [turn]);
  }
  const versions = [...byVersion.keys()].sort((a, b) => (b ?? -1) - (a ?? -1));
  const steps: ChatVersionedStepCount[] = [];
  for (const version of versions) {
    const summary = summarizeChatTurns(byVersion.get(version) ?? [], options);
    steps.push(
      ...summary.nodes.map((n) => ({ version, ...n }))
    );
  }
  return steps;
}
