// packages/features/ai/src/chatbot/summarizeConversations.ts

/**
 * @fileoverview Conversation statistics
 * @description Conversations computed from their stored turns (`chatConversationsFromTurns`:
 * no derived table), then pure figures over them: how they ended, CSAT and its comments, rated
 * answers, model cost, and the same outcome counts by audience (`role/tier`), device, entry and
 * tree version. A conversation whose `outcome` is `action` counts as a hand-off when its action is
 * one of the app's `handoffActions` (the contract's actions flagged `handoff`). No React, no I/O.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_CSAT_POOR_MAX, CHAT_CSAT_SCORES } from '@donotdev/core';
import type {
  ChatCsatScore,
  ChatStoredConversation,
  ChatStoredTurn,
} from '@donotdev/core';

/** The first non-null value of a field over turns in `seq` order. */
const firstOf = <T>(
  turns: readonly ChatStoredTurn[],
  pick: (turn: ChatStoredTurn) => T | null
): T | null => {
  for (const turn of turns) {
    const value = pick(turn);
    if (value !== null) return value;
  }
  return null;
};

/**
 * The bot's conversations from their stored turns (any order, one turn per conversation and
 * `seq`), newest last activity first. Per conversation: tree version (the latest), audience
 * (`role/tier`), language, entry, device, first page and login of its first turns, first and last
 * instants, turn and typed-message counts, model cost, latest CSAT score and comment.
 * **Outcome rule (the only one):** an action ran: `action`,
 * `outcomeAction` = the latest action that ran; else a bot turn with `ended` exists or a CSAT
 * score was given: `answered`; else `abandoned`. A conversation started before the first turn
 * read counts from the turns read.
 *
 * @param turns - Stored turns (`readChatTurns`)
 * @returns Conversations, newest last activity first
 */
export function chatConversationsFromTurns(
  turns: readonly ChatStoredTurn[]
): ChatStoredConversation[] {
  const byConversation = new Map<string, ChatStoredTurn[]>();
  for (const turn of turns) {
    const list = byConversation.get(turn.conversationId);
    if (list) list.push(turn);
    else byConversation.set(turn.conversationId, [turn]);
  }
  const conversations: ChatStoredConversation[] = [];
  for (const [conversationId, unsorted] of byConversation) {
    const list = [...unsorted].sort((a, b) => a.seq - b.seq);
    const first = list[0];
    const last = list[list.length - 1];
    if (!first || !last) continue;
    let typedCount = 0;
    let ended = false;
    let costUsd = 0;
    let treeVersion: number | null = null;
    let outcomeAction: string | null = null;
    let csatScore: ChatCsatScore | null = null;
    let csatComment: string | null = null;
    for (const turn of list) {
      if (turn.actor === 'user' && turn.input?.text !== undefined) typedCount += 1;
      if (turn.ended) ended = true;
      if (typeof turn.cost?.usd === 'number') costUsd += turn.cost.usd;
      if (turn.treeVersion !== undefined)
        treeVersion = Math.max(treeVersion ?? 0, turn.treeVersion);
      for (const output of turn.outputs ?? []) {
        if (output.type === 'action') outcomeAction = output.action;
      }
      if (turn.input?.csat) {
        csatScore = turn.input.csat.score;
        csatComment = turn.input.csat.comment ?? null;
      }
    }
    const role = firstOf(list, (turn) => turn.role);
    const tier = firstOf(list, (turn) => turn.tier);
    conversations.push({
      conversationId,
      tenantId: first.tenantId,
      treeVersion,
      audience: role !== null && tier !== null ? `${role}/${tier}` : null,
      language: firstOf(list, (turn) => turn.language),
      channel: first.channel,
      entry: firstOf(list, (turn) => turn.entry),
      firstPage: firstOf(list, (turn) => turn.page),
      device: firstOf(list, (turn) => turn.device),
      startedAt: list.reduce((min, turn) => (turn.at < min ? turn.at : min), first.at),
      lastAt: list.reduce((max, turn) => (turn.at > max ? turn.at : max), first.at),
      turnCount: list.length,
      typedCount,
      outcome:
        outcomeAction !== null
          ? 'action'
          : ended || csatScore !== null
            ? 'answered'
            : 'abandoned',
      outcomeAction,
      csatScore,
      csatComment,
      costUsd,
      userId: first.userId,
    });
  }
  return conversations.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Options of {@link summarizeChatConversations}. */
export interface ChatConversationsSummaryOptions {
  /** Actions that hand the visitor to a person: an `action` outcome with one of these is a hand-off. */
  handoffActions?: readonly string[];
  /** Most CSAT comments listed (poor ratings first, then newest first). Default 50. */
  commentLimit?: number;
}

const DEFAULT_COMMENT_LIMIT = 50;

/** Outcome counts of a group of conversations. */
export interface ChatOutcomeCounts {
  conversations: number;
  answered: number;
  handoff: number;
  action: number;
  abandoned: number;
}

/** {@link ChatOutcomeCounts} of one value of a dimension (`key` null: the conversation had none). */
export interface ChatOutcomeBreakdownRow extends ChatOutcomeCounts {
  key: string | null;
}

/** A comment a visitor left with the conversation's final CSAT score. */
export interface ChatCsatComment {
  conversationId: string;
  /** ISO timestamp of the conversation's last turn. */
  at: string;
  score: ChatCsatScore;
  comment: string;
  /** The score is poor (up to `CHAT_CSAT_POOR_MAX`): the comment says what went wrong. */
  poor: boolean;
}

/** Figures of {@link summarizeChatConversations}. */
export interface ChatConversationsSummary extends ChatOutcomeCounts {
  /**
   * End ratings (1-3), latest of each rated conversation. `comments`: poor ratings first (what
   * went wrong: the point of the rating), then newest first.
   */
  csat: {
    count: number;
    average: number | null;
    /** Rated conversations per score. */
    scores: Record<ChatCsatScore, number>;
    /** Conversations rated poor (up to `CHAT_CSAT_POOR_MAX`). */
    poor: number;
    comments: ChatCsatComment[];
  };
  costUsd: number;
  by: {
    audience: ChatOutcomeBreakdownRow[];
    device: ChatOutcomeBreakdownRow[];
    entry: ChatOutcomeBreakdownRow[];
    /** Tree version, as text. */
    version: ChatOutcomeBreakdownRow[];
  };
}

const emptyCounts = (): ChatOutcomeCounts => ({
  conversations: 0,
  answered: 0,
  handoff: 0,
  action: 0,
  abandoned: 0,
});

/**
 * Figures over the conversations of a period.
 *
 * @param conversations - Conversations (`chatConversationsFromTurns`)
 * @param options - Hand-off actions, comment limit
 * @returns Outcome counts, CSAT, cost, breakdowns (largest group first)
 */
export function summarizeChatConversations(
  conversations: readonly ChatStoredConversation[],
  options: ChatConversationsSummaryOptions = {}
): ChatConversationsSummary {
  const handoff = new Set(options.handoffActions ?? []);
  const total = emptyCounts();
  const groups = {
    audience: new Map<string | null, ChatOutcomeCounts>(),
    device: new Map<string | null, ChatOutcomeCounts>(),
    entry: new Map<string | null, ChatOutcomeCounts>(),
    version: new Map<string | null, ChatOutcomeCounts>(),
  };
  const comments: ChatCsatComment[] = [];
  let csatCount = 0;
  let csatSum = 0;
  let poor = 0;
  const scores = Object.fromEntries(
    CHAT_CSAT_SCORES.map((score) => [score, 0])
  ) as Record<ChatCsatScore, number>;
  let costUsd = 0;

  for (const c of conversations) {
    const outcome =
      c.outcome === 'action' && c.outcomeAction !== null && handoff.has(c.outcomeAction)
        ? 'handoff'
        : c.outcome;
    const keys = {
      audience: c.audience,
      device: c.device,
      entry: c.entry,
      version: c.treeVersion === null ? null : String(c.treeVersion),
    };
    for (const counts of [
      total,
      ...(Object.keys(groups) as (keyof typeof groups)[]).map((dimension) => {
        const found = groups[dimension].get(keys[dimension]) ?? emptyCounts();
        groups[dimension].set(keys[dimension], found);
        return found;
      }),
    ]) {
      counts.conversations += 1;
      counts[outcome] += 1;
    }
    if (c.csatScore !== null) {
      const isPoor = c.csatScore <= CHAT_CSAT_POOR_MAX;
      csatCount += 1;
      csatSum += c.csatScore;
      scores[c.csatScore] += 1;
      if (isPoor) poor += 1;
      if (c.csatComment !== null) {
        comments.push({
          conversationId: c.conversationId,
          at: c.lastAt,
          score: c.csatScore,
          comment: c.csatComment,
          poor: isPoor,
        });
      }
    }
    costUsd += c.costUsd;
  }

  const rows = (map: Map<string | null, ChatOutcomeCounts>): ChatOutcomeBreakdownRow[] =>
    [...map.entries()]
      .map(([key, counts]) => ({ key, ...counts }))
      .sort((a, b) => b.conversations - a.conversations);
  comments.sort(
    (a, b) => Number(b.poor) - Number(a.poor) || b.at.localeCompare(a.at)
  );

  return {
    ...total,
    csat: {
      count: csatCount,
      average: csatCount === 0 ? null : csatSum / csatCount,
      scores,
      poor,
      comments: comments.slice(0, options.commentLimit ?? DEFAULT_COMMENT_LIMIT),
    },
    costUsd,
    by: {
      audience: rows(groups.audience),
      device: rows(groups.device),
      entry: rows(groups.entry),
      version: rows(groups.version),
    },
  };
}
