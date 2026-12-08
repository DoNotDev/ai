// packages/features/ai/src/chatbot/__tests__/turnQueue.test.ts

import { describe, expect, test } from 'vitest';

import { DoNotDevError, ERROR_CODES } from '@donotdev/core';
import type { ChatTurnRecord } from '@donotdev/core';

import {
  CHAT_TURNS_MAX_PER_CALL,
  createChatTurnQueue,
  isChatTurnConflict,
  toChatTurnBatches,
} from '../turnQueue';
import type { ChatTurnRow } from '@donotdev/core';

const row = (conversationId: string, seq: number): ChatTurnRow => {
  const turn: ChatTurnRecord = {
    conversationId,
    tenantId: 'probe',
    seq,
    at: '2026-11-30T10:00:00.000Z',
    channel: 'web',
    actor: 'bot',
    nodeId: 'welcome',
    level: 'L0',
  };
  return { ...turn, page: '/', language: 'fr' };
};

describe('toChatTurnBatches', () => {
  test('one conversation per call, order kept', () => {
    const batches = toChatTurnBatches([row('a', 1), row('b', 1), row('a', 2)]);
    expect(batches.map((b) => b.map((r) => `${r.conversationId}${r.seq}`))).toEqual([['a1', 'a2'], ['b1']]);
  });
  test('at most 20 turns per call', () => {
    const rows = Array.from({ length: 45 }, (_, i) => row('a', i + 1));
    const batches = toChatTurnBatches(rows);
    expect(batches.map((b) => b.length)).toEqual([CHAT_TURNS_MAX_PER_CALL, CHAT_TURNS_MAX_PER_CALL, 5]);
    expect(batches[1]![0]!.seq).toBe(21);
  });
  test('nothing in, nothing out', () => {
    expect(toChatTurnBatches([])).toEqual([]);
  });
});

describe('createChatTurnQueue', () => {
  test('flush sends everything queued, once', async () => {
    const sent: ChatTurnRow[][] = [];
    const queue = createChatTurnQueue({ sink: { append: async (b) => void sent.push([...b]) }, onError: () => {}, delayMs: 60_000 });
    queue.push(row('a', 1));
    queue.push(row('a', 2));
    await queue.flush();
    await queue.flush();
    expect(sent.map((b) => b.length)).toEqual([2]);
  });

  test('the timer flushes by itself', async () => {
    const sent: ChatTurnRow[][] = [];
    const queue = createChatTurnQueue({ sink: { append: async (b) => void sent.push([...b]) }, onError: () => {}, delayMs: 5 });
    queue.push(row('a', 1));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(sent.length).toBe(1);
  });

  test("a conflict (by code) drops the batch and the conversation's waiting turns, reported once, never retried", async () => {
    const sent: string[] = [];
    const errors: [boolean, number][] = [];
    const conflict = new DoNotDevError('Request failed.', ERROR_CODES.CONFLICT);
    const queue = createChatTurnQueue({
      sink: {
        append: async (batch) => {
          if (batch[0]?.conversationId === 'a' && batch[0].seq === 1) throw conflict;
          sent.push(...batch.map((turn) => `${turn.conversationId}${turn.seq}`));
        },
      },
      onError: (error, batch, willRetry) => {
        expect(isChatTurnConflict(error)).toBe(true);
        errors.push([willRetry, batch.length]);
      },
      delayMs: 60_000,
    });
    // 25 turns of `a` (two batches: the second is dropped with the first), one of `b`.
    const pushed = Array.from({ length: 25 }, (_, i) => queue.push(row('a', i + 1)));
    const other = queue.push(row('b', 1));
    await queue.flush();
    await queue.flush();
    expect(errors).toEqual([[false, CHAT_TURNS_MAX_PER_CALL]]);
    expect(sent).toEqual(['b1']);
    await expect(pushed[24]).rejects.toBe(conflict);
    await expect(other).resolves.toBeUndefined();
    expect(isChatTurnConflict(new DoNotDevError('x', ERROR_CODES.ALREADY_EXISTS))).toBe(false);
  });

  test('a rate-limit refusal (by code) is dropped at once, never retried', async () => {
    let calls = 0;
    const errors: boolean[] = [];
    const queue = createChatTurnQueue({
      sink: {
        append: async () => {
          calls += 1;
          throw new DoNotDevError('Request failed.', ERROR_CODES.RATE_LIMIT_EXCEEDED);
        },
      },
      onError: (_error, _batch, willRetry) => errors.push(willRetry),
      delayMs: 60_000,
    });
    queue.push(row('a', 1));
    await queue.flush();
    await queue.flush();
    expect(calls).toBe(1);
    expect(errors).toEqual([false]);
    queue.stashPending();
  });

  test('push settles with the turn: resolves once saved (a retry included), rejects once dropped', async () => {
    let calls = 0;
    const saved = createChatTurnQueue({
      sink: {
        append: async () => {
          calls += 1;
          if (calls === 1) throw new Error('blip');
        },
      },
      onError: () => {},
      delayMs: 60_000,
    });
    const first = saved.push(row('a', 1));
    await saved.flush();
    await saved.flush();
    await expect(first).resolves.toBeUndefined();

    const dropped = createChatTurnQueue({
      sink: {
        append: async () => {
          throw new DoNotDevError('Request failed.', ERROR_CODES.RATE_LIMIT_EXCEEDED);
        },
      },
      onError: () => {},
      delayMs: 60_000,
    });
    const refused = dropped.push(row('a', 1));
    await dropped.flush();
    await expect(refused).rejects.toBeInstanceOf(DoNotDevError);
  });

  test('a failed batch is retried once, then dropped', async () => {
    let calls = 0;
    const errors: boolean[] = [];
    const queue = createChatTurnQueue({
      sink: {
        append: async () => {
          calls += 1;
          throw new Error('rpc down');
        },
      },
      onError: (_error, _batch, willRetry) => void errors.push(willRetry),
      delayMs: 60_000,
    });
    queue.push(row('a', 1));
    await queue.flush();
    await queue.flush();
    await queue.flush();
    expect(calls).toBe(2);
    expect(errors).toEqual([true, false]);
  });

  test('a retry that succeeds is sent once more only', async () => {
    let calls = 0;
    const queue = createChatTurnQueue({
      sink: {
        append: async () => {
          calls += 1;
          if (calls === 1) throw new Error('blip');
        },
      },
      onError: () => {},
      delayMs: 60_000,
    });
    queue.push(row('a', 1));
    await queue.flush();
    await queue.flush();
    await queue.flush();
    expect(calls).toBe(2);
  });

  test('unconfirmed turns go to the stash on pagehide and are sent first by the next queue', async () => {
    let stored: ChatTurnRow[] = [];
    const stash = {
      save: (rows: readonly ChatTurnRow[]) => {
        stored = [...rows];
      },
      take: () => {
        const rows = stored;
        stored = [];
        return rows;
      },
    };
    // First page: the send never settles (cancelled by the navigation).
    const first = createChatTurnQueue({ sink: { append: () => new Promise<void>(() => {}) }, onError: () => {}, delayMs: 10_000, stash });
    first.push(row('a', 1));
    void first.flush();
    first.push(row('a', 2));
    first.stashPending();
    expect(stored.map((r) => r.seq)).toEqual([1, 2]);

    // Next page: the stashed turns are queued and sent; the stash is emptied.
    const sent: number[] = [];
    const second = createChatTurnQueue({
      sink: {
        append: async (batch) => {
          sent.push(...batch.map((r) => r.seq));
        },
      },
      onError: () => {},
      delayMs: 10_000,
      stash,
    });
    expect(stored).toEqual([]);
    await second.flush();
    expect(sent).toEqual([1, 2]);
    second.stashPending();
    expect(stored).toEqual([]);
  });

  test('a message that only names a rate limit is not one: retried once (detection by code)', async () => {
    const errors: boolean[] = [];
    const queue = createChatTurnQueue({
      sink: {
        append: async () => {
          throw new Error('rate-limit-exceeded: try again later');
        },
      },
      onError: (_error, _batch, willRetry) => void errors.push(willRetry),
      delayMs: 60_000,
    });
    queue.push(row('a', 1));
    await queue.flush();
    await queue.flush();
    expect(errors).toEqual([true, false]);
  });
});
