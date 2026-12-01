// packages/features/ai/src/chatbot/summarizeTurns.ts

/**
 * @fileoverview Chatbot turn analytics
 * @description Pure summary of stored turn records (`ChatTurnRecord`, any number of
 * conversations) for an operator dashboard: answer levels and cost, most visited nodes,
 * typed messages the router could not place, actions run, human handoffs and conversation ratings (CSAT).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatCsatScore,
  ChatLevel,
  ChatTurnRecord,
} from '@donotdev/core';
import {
  CHAT_CSAT_SCORES,
  CHAT_LEVELS,
} from '@donotdev/core';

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
  /** Node the tree runs when typed text matched nothing (`tree.freeText.fallback`). */
  fallbackNodeId?: string;
  /** Actions that hand the visitor to a human (e.g. an e-mail or live-chat action). */
  handoffActions?: readonly string[];
  /** Most unmatched texts listed, newest first. Default 50. */
  unmatchedLimit?: number;
}

/** A typed message that reached the fallback node. */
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
  /** Bot turns per node. */
  nodes: { nodeId: string; count: number }[];
  /** Typed messages; `unmatched` ones reached `fallbackNodeId`. */
  typed: {
    total: number;
    unmatched: number;
    unmatchedTexts: ChatUnmatchedText[];
  };
  /** Actions run by bot turns. */
  actions: { action: string; count: number }[];
  /** Conversations that ran at least one of `handoffActions`. */
  handoffConversations: number;
  /** Conversation ratings (CSAT), the latest score of each rated conversation. */
  csat: {
    /** Rated conversations. */
    count: number;
    /** Mean score, `null` when none. */
    average: number | null;
    /** Rated conversations per score. */
    scores: Record<ChatCsatScore, number>;
  };
}

const DEFAULT_UNMATCHED_LIMIT = 50;

const byCount = (a: { count: number }, b: { count: number }) => b.count - a.count;

const increment = (counts: Map<string, number>, name: string) =>
  counts.set(name, (counts.get(name) ?? 0) + 1);

/**
 * Summarises stored chatbot turns for an operator dashboard. Pure; order of `turns` does not
 * matter (they are grouped by conversation and ordered by `seq`).
 *
 * @param turns - Turn records of any number of conversations
 * @param options - Fallback node, handoff actions, unmatched list size
 * @returns Counts, cost, unmatched typed texts, actions, handoffs and the end rating
 *
 * @example
 * ```ts
 * const summary = summarizeChatTurns(rows, {
 *   fallbackNodeId: tenant.tree.freeText?.fallback,
 *   handoffActions: ['contactSupport'],
 * });
 * summary.csat.average; // mean end rating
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
  const csatScores = Object.fromEntries(
    CHAT_CSAT_SCORES.map((score) => [score, 0])
  ) as Record<ChatCsatScore, number>;
  let csatCount = 0;
  let csatSum = 0;

  for (const list of byConversation.values()) {
    list.sort((a, b) => a.seq - b.seq);
    let handedOff = false;
    /** Latest conversation score (turns are in seq order). */
    let conversationScore: ChatCsatScore | null = null;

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
      const rating = turn.input?.csat;
      if (rating) {
        conversationScore = rating.score;
        continue;
      }
      const text = turn.input?.text;
      if (text === undefined) continue;
      typedTotal += 1;
      const answer = list.slice(index + 1).find((next) => next.actor === 'bot');
      if (
        options.fallbackNodeId !== undefined &&
        answer?.nodeId === options.fallbackNodeId
      ) {
        unmatchedTexts.push({ conversationId: turn.conversationId, at: turn.at, text });
      }
    }

    if (handedOff) handoffConversations += 1;
    if (conversationScore !== null) {
      csatCount += 1;
      csatSum += conversationScore;
      csatScores[conversationScore] += 1;
    }
  }

  unmatchedTexts.sort((a, b) => b.at.localeCompare(a.at));

  return {
    conversations: byConversation.size,
    turns: turns.length,
    botTurnsByLevel,
    modelCalls,
    costUsd,
    nodes: [...nodes].map(([nodeId, count]) => ({ nodeId, count })).sort(byCount),
    typed: {
      total: typedTotal,
      unmatched: unmatchedTexts.length,
      unmatchedTexts: unmatchedTexts.slice(0, unmatchedLimit),
    },
    actions: [...actions].map(([action, count]) => ({ action, count })).sort(byCount),
    handoffConversations,
    csat: {
      count: csatCount,
      average: csatCount === 0 ? null : csatSum / csatCount,
      scores: csatScores,
    },
  };
}

// =============================================================================
// Per tree version
// =============================================================================

/** A turn with the published tree version that produced it (`ChatTurnRecord.treeVersion`). */
export type ChatVersionedTurnInput = ChatTurnInput &
  Pick<ChatTurnRecord, 'treeVersion'>;

/** How often a step ran, in one tree version (`null`: a code-defined tree, no version). */
export interface ChatVersionedStepCount {
  version: number | null;
  nodeId: string;
  count: number;
}

/**
 * The per-step counts (`summarizeChatTurns` `nodes`) of each tree version apart: a step edited
 * and republished is never mixed with its former text. Newest version first (turns without a
 * version last), then the summary's own order.
 *
 * @param turns - Turns of the period
 * @param options - Same options as the overall summary
 * @returns Step counts per version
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
      ...summary.nodes.map((n) => ({ version, nodeId: n.nodeId, count: n.count }))
    );
  }
  return steps;
}
