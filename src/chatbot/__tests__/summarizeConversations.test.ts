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
  audience: 'guest',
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
  csatScore: null,
  csatComment: null,
  costUsd: 0,
  userId: null,
  ...over,
});

describe('summarizeChatConversations', () => {
  const rows = [
    conversation('a'),
    conversation('b', { outcome: 'action', outcomeAction: 'openSignup', entry: 'teaser', device: 'phone' }),
    conversation('c', { outcome: 'action', outcomeAction: 'contactTeam', audience: 'member', treeVersion: 3 }),
    conversation('d', { outcome: 'abandoned', audience: null, entry: null, device: null, treeVersion: null }),
    conversation('e', { csatScore: 3, csatComment: 'Quick', costUsd: 0.25, lastAt: '2026-11-30T11:00:00.000Z' }),
    conversation('f', { csatScore: 1, costUsd: 0.5, lastAt: '2026-11-30T09:00:00.000Z' }),
  ];

  it('counts outcomes, a hand-off action apart from the other actions', () => {
    const s = summarizeChatConversations(rows, { handoffActions: ['contactTeam'] });
    expect(s).toMatchObject({ conversations: 6, answered: 3, handoff: 1, action: 1, abandoned: 1 });
    expect(summarizeChatConversations(rows)).toMatchObject({ handoff: 0, action: 2 });
  });

  it('CSAT (1-3) average, per score, poor count; comments of poor ratings first, then newest, capped', () => {
    const s = summarizeChatConversations(
      [
        ...rows,
        conversation('g', { csatScore: 2, csatComment: 'Too slow', lastAt: '2026-11-30T08:00:00.000Z' }),
        conversation('h', { csatScore: 1, csatComment: 'Wrong product', lastAt: '2026-11-30T12:00:00.000Z' }),
      ],
      { commentLimit: 2 }
    );
    expect(s.csat.count).toBe(4);
    expect(s.csat.average).toBeCloseTo(7 / 4);
    expect(s.csat.scores).toEqual({ 1: 2, 2: 1, 3: 1 });
    expect(s.csat.poor).toBe(3);
    // The newest comment ('e', a good rating, 11:00) comes after every poor one.
    expect(s.csat.comments).toEqual([
      { conversationId: 'h', at: '2026-11-30T12:00:00.000Z', score: 1, comment: 'Wrong product', poor: true },
      { conversationId: 'g', at: '2026-11-30T08:00:00.000Z', score: 2, comment: 'Too slow', poor: true },
    ]);
    expect('thumbs' in s).toBe(false);
    expect(s.costUsd).toBeCloseTo(0.75);
  });

  it('breakdowns by audience, device, entry and version, largest first, missing values as null', () => {
    const s = summarizeChatConversations(rows, { handoffActions: ['contactTeam'] });
    expect(s.by.audience.map((r) => [r.key, r.conversations])).toEqual([['guest', 4], ['member', 1], [null, 1]]);
    expect(s.by.audience[1]).toMatchObject({ key: 'member', handoff: 1, answered: 0 });
    expect(s.by.device.map((r) => r.key)).toEqual(['desktop', 'phone', null]);
    expect(s.by.entry.find((r) => r.key === 'teaser')).toMatchObject({ conversations: 1, action: 1 });
    expect(s.by.version.map((r) => r.key)).toEqual(['2', '3', null]);
  });

  it('nothing in, empty figures', () => {
    expect(summarizeChatConversations([])).toMatchObject({
      conversations: 0,
      csat: { count: 0, average: null, scores: { 1: 0, 2: 0, 3: 0 }, poor: 0, comments: [] },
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
    role: 'user',
    tier: 'pro',
    entry: seq === 1 ? 'teaser' : null,
    device: 'phone',
    ...over,
  });

  it('computes each conversation from its turns (outcome rule, CSAT, cost; old answer ratings ignored)', () => {
    const conversations = chatConversationsFromTurns([
      // a: typed, rated an answer (old data, ignored), an action ran, CSAT with a comment.
      turn('a', 3, { actor: 'user', input: { feedback: { seq: 2, rating: 'up' } } as never }),
      turn('a', 1),
      turn('a', 2, { actor: 'user', input: { text: 'hi' }, cost: { provider: 'p', model: 'm', inputTokens: 1, outputTokens: 0, usd: 0.25 } }),
      turn('a', 4, { actor: 'user', input: { feedback: { seq: 2, rating: 'down' } } as never }),
      turn('a', 5, { outputs: [{ type: 'action', action: 'contactSupport' }] }),
      turn('a', 6, { actor: 'user', input: { csat: { score: 3, comment: 'Quick' } } }),
      // b: reached an end; c: nothing.
      turn('b', 1, { ended: true, treeVersion: 3 }),
      turn('c', 1, { role: null, tier: null }),
    ]);
    expect(conversations.map((c) => c.conversationId)).toEqual(['a', 'b', 'c']);
    const [a, b, c] = conversations;
    expect(a).toMatchObject({
      audience: 'user/pro',
      entry: 'teaser',
      firstPage: '/shop',
      device: 'phone',
      startedAt: '2026-11-30T10:01:00.000Z',
      lastAt: '2026-11-30T10:06:00.000Z',
      turnCount: 6,
      typedCount: 1,
      outcome: 'action',
      outcomeAction: 'contactSupport',
      csatScore: 3,
      csatComment: 'Quick',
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
