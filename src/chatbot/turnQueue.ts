// packages/features/ai/src/chatbot/turnQueue.ts

/**
 * @fileoverview Batched turn sink
 * @description Queues the engine's turn records and saves them in batches through a sink (the
 * bot's CRUD writes, `appendChatTurns`: 1 to {@link CHAT_TURNS_MAX_PER_CALL} turns of one
 * conversation per call), after a quiet time, on demand (`pagehide`, hidden tab), with one retry
 * (none after a rate-limit refusal or a conflict) and a stash for the turns a page could not
 * confirm. A conflict (another device of the account wrote a turn number first) drops the
 * conversation's waiting turns: the bot reopens it from the server. No React, no window: the bot
 * wires the page events and the stash.
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { DoNotDevError, ERROR_CODES } from '@donotdev/core';
import type { ChatTurnRow } from '@donotdev/core';

/**
 * Where turns are saved: 1 to {@link CHAT_TURNS_MAX_PER_CALL} turns of ONE conversation per
 * call; rejects on failure. A turn already saved (conversation, seq: the database's unique index)
 * counts as saved: a retry is safe. Another turn stored under a turn's key rejects with
 * `ERROR_CODES.CONFLICT` ({@link isChatTurnConflict}).
 */
export interface ChatTurnSink {
  append(batch: readonly ChatTurnRow[]): Promise<void>;
}

/** Turns per `ChatTurnSink.append` call, at most. */
export const CHAT_TURNS_MAX_PER_CALL = 20;

/** Quiet time between a first queued turn and its flush, in ms. */
export const CHAT_TURNS_FLUSH_MS = 2000;

/**
 * Splits rows into calls of one conversation each, at most {@link CHAT_TURNS_MAX_PER_CALL}, order
 * kept.
 *
 * @param rows - Queued rows
 * @returns Batches
 */
export function toChatTurnBatches(
  rows: readonly ChatTurnRow[]
): ChatTurnRow[][] {
  const byConversation = new Map<string, ChatTurnRow[]>();
  for (const row of rows) {
    const list = byConversation.get(row.conversationId);
    if (list) list.push(row);
    else byConversation.set(row.conversationId, [row]);
  }
  const batches: ChatTurnRow[][] = [];
  for (const list of byConversation.values()) {
    for (let i = 0; i < list.length; i += CHAT_TURNS_MAX_PER_CALL) {
      batches.push(list.slice(i, i + CHAT_TURNS_MAX_PER_CALL));
    }
  }
  return batches;
}

/**
 * True for the entity's create rate-limit refusal (`chatbotTurnEntity.rateLimit`): a
 * `DoNotDevError` with code `ERROR_CODES.RATE_LIMIT_EXCEEDED` (by code, never by message text).
 * The batch is dropped, never retried.
 */
export const isChatTurnsRateLimited = (error: unknown): boolean =>
  error instanceof DoNotDevError &&
  error.code === ERROR_CODES.RATE_LIMIT_EXCEEDED;

/**
 * True for a turn whose key (conversation, seq) holds another turn (`appendChatTurns`: another
 * device of the same account wrote that number first): a `DoNotDevError` with code
 * `ERROR_CODES.CONFLICT` (by code). The queue drops the conversation's waiting turns, never
 * retried; the bot reopens the conversation from the server.
 */
export const isChatTurnConflict = (error: unknown): boolean =>
  error instanceof DoNotDevError && error.code === ERROR_CODES.CONFLICT;

/**
 * Keeps the turns not confirmed saved across a page load: a send started on `pagehide` is
 * cancelled by the navigation. Resending is safe: a turn already saved (conversation, seq) counts
 * as saved.
 */
export interface ChatTurnStash {
  save(rows: readonly ChatTurnRow[]): void;
  /** Returns the stashed rows and forgets them. */
  take(): ChatTurnRow[];
}

/** Options of {@link createChatTurnQueue}. */
export interface ChatTurnQueueOptions {
  /** Where turns are saved (the bot: `appendChatTurns`). */
  sink: ChatTurnSink;
  /** Reports a failed send (logged with context by the caller). */
  onError: (
    error: unknown,
    batch: readonly ChatTurnRow[],
    willRetry: boolean
  ) => void;
  /** Quiet time before a flush, default {@link CHAT_TURNS_FLUSH_MS}. */
  delayMs?: number;
  /** Where unconfirmed turns wait across a page load; they are queued again on creation. */
  stash?: ChatTurnStash;
}

/** A turn queue. */
export interface ChatTurnQueue {
  /**
   * Queues a turn; the first one of a quiet period schedules a flush. Resolves once the turn is
   * saved; rejects when it is dropped (the failure goes to `onError`). Turns stashed on
   * `pagehide` never settle on this page.
   */
  push(row: ChatTurnRow): Promise<void>;
  /** Sends everything queued now (pagehide, hidden tab). Resolves when done. */
  flush(): Promise<void>;
  /** Saves every turn not confirmed yet (queued or being sent) to the stash: call it on `pagehide`. */
  stashPending(): void;
}

interface Queued {
  row: ChatTurnRow;
  /** Failed sends so far. */
  failures: number;
}

/** Settles a turn's `push` promise. */
interface Waiter {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/**
 * Queue with a timer flush. A failed batch is retried once, at the next flush (never in a loop),
 * except a rate-limit refusal, dropped at once; a second failure drops it (the error is reported
 * both times). A conflict ({@link isChatTurnConflict}) drops the batch and every waiting turn of
 * its conversation (reported once, with the batch). Sends are serialised. Turns a previous page
 * stashed are queued first.
 *
 * @param options - Sink, error report, delay, stash
 * @returns The queue
 */
export function createChatTurnQueue({
  sink,
  onError,
  delayMs = CHAT_TURNS_FLUSH_MS,
  stash,
}: ChatTurnQueueOptions): ChatTurnQueue {
  let queued: Queued[] = [];
  /** Turns queued or being sent, not confirmed saved yet. */
  const unconfirmed = new Set<ChatTurnRow>();
  /** `push` promises of the unconfirmed turns. */
  const waiters = new Map<ChatTurnRow, Waiter>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> = Promise.resolve();

  const schedule = () => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, delayMs);
  };

  const drop = (rows: readonly ChatTurnRow[], error: unknown): void => {
    for (const dropped of rows) {
      unconfirmed.delete(dropped);
      waiters.get(dropped)?.reject(error);
      waiters.delete(dropped);
    }
  };

  const run = async () => {
    const taken = queued;
    queued = [];
    const failuresOf = new Map(taken.map((q) => [q.row, q.failures]));
    /** Conversations a conflict stopped: their remaining turns are dropped. */
    const conflicts = new Map<string, unknown>();
    for (const batch of toChatTurnBatches(taken.map((q) => q.row))) {
      const conversationId = batch[0]?.conversationId ?? '';
      if (conflicts.has(conversationId)) {
        drop(batch, conflicts.get(conversationId));
        continue;
      }
      try {
        await sink.append(batch);
        for (const sent of batch) {
          unconfirmed.delete(sent);
          waiters.get(sent)?.resolve();
          waiters.delete(sent);
        }
      } catch (error) {
        if (isChatTurnConflict(error)) {
          conflicts.set(conversationId, error);
          const waiting = queued.filter(
            (q) => q.row.conversationId === conversationId
          );
          queued = queued.filter(
            (q) => q.row.conversationId !== conversationId
          );
          onError(error, batch, false);
          drop([...batch, ...waiting.map((q) => q.row)], error);
          continue;
        }
        const retry =
          !isChatTurnsRateLimited(error) &&
          batch.every((row) => (failuresOf.get(row) ?? 0) === 0);
        onError(error, batch, retry);
        if (retry) queued.push(...batch.map((row) => ({ row, failures: 1 })));
        else drop(batch, error);
      }
    }
    if (queued.length > 0) schedule();
  };

  function flush(): Promise<void> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    running = running.then(run);
    return running;
  }

  const push = (row: ChatTurnRow): Promise<void> => {
    const saved = new Promise<void>((resolve, reject) => {
      waiters.set(row, { resolve, reject });
    });
    // Nobody may wait on it (stashed turns): a drop is reported by `onError`, never unhandled.
    saved.catch(() => {});
    queued.push({ row, failures: 0 });
    unconfirmed.add(row);
    schedule();
    return saved;
  };

  for (const row of stash?.take() ?? []) void push(row);

  return {
    push,
    flush,
    stashPending() {
      stash?.save([...unconfirmed]);
    },
  };
}
