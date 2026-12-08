import { describe, expect, it } from 'vitest';
import type { ChatStoredConversation, ChatStoredTurn } from '@donotdev/core';

import {
  chatConversationsFromTurns,
  summarizeChatConversations,
} from '../summarizeConversations';

const conversation = (id: string, over: Partial<ChatStoredConversation> = {}): ChatStoredConversation => ({
  conversationId: id,
  tenantId: 'shop',
  treeVersion: 2,
  audience: 'public',
  language: 'en',
  channel: 'web',
  entry: 'launcher',
  firstPage: '/',
  device: 'desktop',
  startedAt: '2026-11-30T10:00:00.000Z',
  lastAt: '2026-11-30T10:05:00.000Z',
  turnCount: 4,
  typedCount: 0,
  outcome: 'answered',
  outcomeAction: null,
  ratingsUp: 0,
  ratingsDown: 0,
  costUsd: 0,
  userId: null,
  ...over,
});

describe('summarizeChatConversations', () => {
  const rows = [
    conversation('a'),
    conversation('b', { outcome: 'action', outcomeAction: 'openSignup', entry: 'teaser', device: 'phone' }),
    conversation('c', { outcome: 'action', outcomeAction: 'contactTeam', audience: 'customer', treeVersion: 3 }),
    conversation('d', { outcome: 'abandoned', audience: null, entry: null, device: null, treeVersion: null }),
    conversation('e', { ratingsUp: 2, costUsd: 0.25, lastAt: '2026-11-30T11:00:00.000Z' }),
    conversation('f', { ratingsDown: 1, ratingsUp: 1, costUsd: 0.5, lastAt: '2026-11-30T09:00:00.000Z' }),
  ];

  it('counts outcomes, a hand-off action apart from the other actions', () => {
    const s = summarizeChatConversations(rows, { handoffActions: ['contactTeam'] });
    expect(s).toMatchObject({ conversations: 6, answered: 3, handoff: 1, action: 1, abandoned: 1 });
    expect(summarizeChatConversations(rows)).toMatchObject({ handoff: 0, action: 2 });
  });

  it('answer ratings: 👍 / 👎 totals; the conversations with a 👎, newest first, capped', () => {
    const s = summarizeChatConversations(
      [...rows, conversation('g', { ratingsDown: 2, lastAt: '2026-11-30T12:00:00.000Z' })],
      { downLimit: 1 }
    );
    expect(s.ratings.up).toBe(3);
    expect(s.ratings.down).toBe(3);
    expect(s.ratings.downConversations).toEqual([
      { conversationId: 'g', at: '2026-11-30T12:00:00.000Z', down: 2 },
    ]);
    expect(s.costUsd).toBeCloseTo(0.75);
  });

  it('breakdowns by audience, device, entry and version, largest first, missing values as null', () => {
    const s = summarizeChatConversations(rows, { handoffActions: ['contactTeam'] });
    expect(s.by.audience.map((r) => [r.key, r.conversations])).toEqual([['public', 4], ['customer', 1], [null, 1]]);
    expect(s.by.audience[1]).toMatchObject({ key: 'customer', handoff: 1, answered: 0 });
    expect(s.by.device.map((r) => r.key)).toEqual(['desktop', 'phone', null]);
    expect(s.by.entry.find((r) => r.key === 'teaser')).toMatchObject({ conversations: 1, action: 1 });
    expect(s.by.version.map((r) => r.key)).toEqual(['2', '3', null]);
  });

  it('nothing in, empty figures', () => {
    expect(summarizeChatConversations([])).toMatchObject({
      conversations: 0,
      ratings: { up: 0, down: 0, downConversations: [] },
      by: { audience: [], device: [], entry: [], version: [] },
    });
  });
});

describe('chatConversationsFromTurns', () => {
  const turn = (
    conversationId: string,
    seq: number,
    over: Partial<ChatStoredTurn> = {}
  ): ChatStoredTurn => ({
    conversationId,
    tenantId: 'shop',
    treeVersion: 2,
    seq,
    at: `2026-11-30T10:0${seq}:00.000Z`,
    channel: 'web',
    actor: 'bot',
    nodeId: 'n',
    level: 'L0',
    userId: seq === 1 ? 'u1' : null,
    page: seq === 1 ? '/shop' : '/cart',
    language: 'en',
    audience: 'pro',
    entry: seq === 1 ? 'teaser' : null,
    device: 'phone',
    ...over,
  });

  it("a rating from a later conversation counts in the rated answer's conversation, not as an input (D8)", () => {
    const [v2, v1] = chatConversationsFromTurns([
      turn('v1', 1),
      turn('v2', 1, { at: '2026-12-01T10:00:00.000Z' }),
      turn('v2', 2, {
        actor: 'user',
        at: '2026-12-01T10:01:00.000Z',
        input: { rating: 'down', ratedSeq: 1, ratedConversationId: 'v1' },
      }),
    ]);
    expect(v1).toMatchObject({ conversationId: 'v1', ratingsDown: 1 });
    expect(v2).toMatchObject({ conversationId: 'v2', ratingsDown: 0, outcome: 'abandoned' });
  });

  it('computes each conversation from its turns (outcome rule, ratings, cost)', () => {
    const conversations = chatConversationsFromTurns([
      // a: typed, rated the first answer 👎 then 👍 (latest wins), an action ran, a former end rating.
      turn('a', 3, { actor: 'user', input: { rating: 'down', ratedSeq: 1 } }),
      turn('a', 1),
      turn('a', 2, { actor: 'user', input: { text: 'hi' }, cost: { provider: 'p', model: 'm', inputTokens: 1, outputTokens: 0, usd: 0.25 } }),
      turn('a', 4, { actor: 'user', input: { rating: 'up', ratedSeq: 1 } }),
      turn('a', 5, { outputs: [{ type: 'action', action: 'contactSupport' }] }),
      turn('a', 6, { actor: 'user', input: { csat: { score: 3, comment: 'Quick' } } }),
      // b: a pick answered by the bot; c: nothing but the bot's first message.
      turn('b', 1, { treeVersion: 3 }),
      turn('b', 2, { actor: 'user', input: { choiceId: 'x' }, treeVersion: 3 }),
      turn('b', 3, { treeVersion: 3 }),
      turn('c', 1, { audience: null }),
    ]);
    expect(conversations.map((c) => c.conversationId)).toEqual(['a', 'b', 'c']);
    const [a, b, c] = conversations;
    expect(a).toMatchObject({
      audience: 'pro',
      entry: 'teaser',
      firstPage: '/shop',
      device: 'phone',
      startedAt: '2026-11-30T10:01:00.000Z',
      lastAt: '2026-11-30T10:06:00.000Z',
      turnCount: 6,
      typedCount: 1,
      outcome: 'action',
      outcomeAction: 'contactSupport',
      ratingsUp: 1,
      ratingsDown: 0,
      costUsd: 0.25,
      userId: 'u1',
    });
    expect(b).toMatchObject({ outcome: 'answered', treeVersion: 3 });
    expect(c).toMatchObject({ outcome: 'abandoned', audience: null });
    expect(
      summarizeChatConversations(conversations, { handoffActions: ['contactSupport'] })
    ).toMatchObject({ conversations: 3, handoff: 1, answered: 1, abandoned: 1 });
  });
});
