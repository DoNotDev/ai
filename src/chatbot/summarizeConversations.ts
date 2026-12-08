// packages/features/ai/src/chatbot/summarizeConversations.ts

/**
 * @fileoverview Conversation statistics
 * @description Conversations computed from their stored turns (`chatConversationsFromTurns`:
 * no derived table), then pure figures over them: how they ended, the 👍 / 👎 ratings of their
 * answers, model cost, and the same outcome counts by audience, device, entry and
 * tree version. A conversation whose `outcome` is `action` counts as a hand-off when its action is
 * one of the app's `handoffActions` (the contract's actions flagged `handoff`). No React, no I/O.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ChatStoredConversation, ChatStoredTurn } from '@donotdev/core';

import { latestChatRatings } from './summarizeTurns';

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
 * level, language, entry, device, first page and login of its first turns, first and last
 * instants, turn and typed-message counts, model cost, answers of the conversation rated 👍 / 👎
 * (the latest rating of each rated answer, also when given in a later conversation from its
 * History). **Outcome rule (the only one):** an action ran: `action`, `outcomeAction` =
 * the latest action that ran; else a bot answer follows a visitor input (a pick, a typed
 * message): `answered`; else `abandoned`. A conversation is one thread: it never ends by itself and
 * spans every turn under its id until the visitor presses « New » or the audience changes (the
 * next one gets a new id). A conversation started before the first turn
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
  /** Latest rating of each answer, counted in the conversation of the rated answer (D8). */
  const ratedByConversation = new Map<string, Array<'up' | 'down' | null>>();
  for (const { conversationId, rating } of latestChatRatings(turns).values()) {
    const list = ratedByConversation.get(conversationId);
    if (list) list.push(rating);
    else ratedByConversation.set(conversationId, [rating]);
  }
  const conversations: ChatStoredConversation[] = [];
  for (const [conversationId, unsorted] of byConversation) {
    const list = [...unsorted].sort((a, b) => a.seq - b.seq);
    const first = list[0];
    const last = list[list.length - 1];
    if (!first || !last) continue;
    let typedCount = 0;
    let costUsd = 0;
    let treeVersion: number | null = null;
    let outcomeAction: string | null = null;
    /** A visitor input happened (pick, typed text; not a rating). */
    let asked = false;
    let answered = false;
    for (const turn of list) {
      if (turn.actor === 'user' && turn.input?.text !== undefined) typedCount += 1;
      // A rating is not an input (counted in the rated answer's conversation, ratedByConversation).
      if (
        turn.actor === 'user' &&
        turn.input?.ratedSeq === undefined &&
        turn.input?.csat === undefined &&
        (turn.input?.choiceId !== undefined ||
          turn.input?.answers !== undefined ||
          turn.input?.text !== undefined)
      ) {
        asked = true;
      } else if (turn.actor === 'bot' && asked) {
        answered = true;
      }
      if (typeof turn.cost?.usd === 'number') costUsd += turn.cost.usd;
      if (turn.treeVersion !== undefined)
        treeVersion = Math.max(treeVersion ?? 0, turn.treeVersion);
      for (const output of turn.outputs ?? []) {
        if (output.type === 'action') outcomeAction = output.action;
      }
    }
    const rated = ratedByConversation.get(conversationId) ?? [];
    conversations.push({
      conversationId,
      tenantId: first.tenantId,
      treeVersion,
      audience: firstOf(list, (turn) => turn.audience),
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
        outcomeAction !== null ? 'action' : answered ? 'answered' : 'abandoned',
      outcomeAction,
      ratingsUp: rated.filter((r) => r === 'up').length,
      ratingsDown: rated.filter((r) => r === 'down').length,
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
  /** Most conversations listed in `ratings.downConversations` (newest first). Default 50. */
  downLimit?: number;
}

const DEFAULT_DOWN_LIMIT = 50;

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

/** A conversation with at least one answer rated 👎 (the visitor's next message usually says why). */
export interface ChatDownConversation {
  conversationId: string;
  /** ISO timestamp of the conversation's last turn. */
  at: string;
  /** Answers rated 👎. */
  down: number;
}

/** Figures of {@link summarizeChatConversations}. */
export interface ChatConversationsSummary extends ChatOutcomeCounts {
  /**
   * Answers rated 👍 (`up`) / 👎 (`down`) over the conversations (latest rating of each answer),
   * and the conversations with a 👎, newest first.
   */
  ratings: {
    up: number;
    down: number;
    downConversations: ChatDownConversation[];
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
 * @param options - Hand-off actions, 👎 list size
 * @returns Outcome counts, ratings, cost, breakdowns (largest group first)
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
  const downConversations: ChatDownConversation[] = [];
  let up = 0;
  let down = 0;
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
    up += c.ratingsUp;
    down += c.ratingsDown;
    if (c.ratingsDown > 0) {
      downConversations.push({
        conversationId: c.conversationId,
        at: c.lastAt,
        down: c.ratingsDown,
      });
    }
    costUsd += c.costUsd;
  }

  const rows = (map: Map<string | null, ChatOutcomeCounts>): ChatOutcomeBreakdownRow[] =>
    [...map.entries()]
      .map(([key, counts]) => ({ key, ...counts }))
      .sort((a, b) => b.conversations - a.conversations);
  downConversations.sort((a, b) => b.at.localeCompare(a.at));

  return {
    ...total,
    ratings: {
      up,
      down,
      downConversations: downConversations.slice(
        0,
        options.downLimit ?? DEFAULT_DOWN_LIMIT
      ),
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
