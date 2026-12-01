import { describe, it, expect } from 'vitest';
import type { ChatOutput } from '@donotdev/core';

import { summarizeChatTurns } from '../summarizeTurns';
import type { ChatTurnInput } from '../summarizeTurns';

let clock = 0;
function turn(conversationId: string, seq: number, over: Partial<ChatTurnInput>): ChatTurnInput {
  clock += 1;
  return {
    conversationId,
    seq,
    at: new Date(Date.UTC(2026, 10, 30, 0, 0, clock)).toISOString(),
    actor: 'bot',
    nodeId: 'n',
    level: 'L0',
    outputs: [],
    ...over,
  };
}
const action = (name: string): ChatOutput[] => [{ type: 'action', action: name }];
const cost = { provider: 'p', model: 'm', inputTokens: 10, outputTokens: 5, usd: 0.25 };

describe('summarizeChatTurns', () => {
  const turns: ChatTurnInput[] = [
    // conversation a: typed text matched; old stored turns may hold per-answer ratings (ignored)
    turn('a', 1, { nodeId: 'welcome' }),
    turn('a', 3, { nodeId: 'advise', level: 'L3', cost }),
    turn('a', 2, { actor: 'user', nodeId: 'welcome', input: { text: 'conseil peau sèche' }, cost }),
    turn('a', 4, { actor: 'user', nodeId: 'advise', input: { feedback: { seq: 3, rating: 'down', reason: 'wrong' } } as never }),
    turn('a', 5, { actor: 'user', nodeId: 'advise', input: { feedback: { seq: 3, rating: 'up' } } as never }),
    // conversation b: typed text unmatched, handoff, an old rating turn
    turn('b', 1, { nodeId: 'welcome' }),
    turn('b', 2, { actor: 'user', nodeId: 'welcome', input: { text: 'livraison en Belgique ?' } }),
    turn('b', 3, { nodeId: 'fallback' }),
    turn('b', 4, { nodeId: 'orders', level: 'L2' }),
    turn('b', 5, { actor: 'user', nodeId: 'orders', input: { feedback: { seq: 4, rating: 'down', reason: 'incomplete' } } as never }),
    turn('b', 6, { nodeId: 'contact', outputs: action('contactHuman') }),
    turn('b', 7, { nodeId: 'cart', outputs: action('openCart') }),
    turn('b', 8, { actor: 'user', nodeId: 'cart', input: { csat: { score: 1 } } }),
    turn('b', 9, { actor: 'user', nodeId: 'cart', input: { csat: { score: 3 } } }),
  ];
  const summary = summarizeChatTurns(turns, { fallbackNodeId: 'fallback', handoffActions: ['contactHuman'] });

  it('counts conversations, turns, levels, model calls and cost', () => {
    expect(summary.conversations).toBe(2);
    expect(summary.turns).toBe(14);
    expect(summary.botTurnsByLevel).toEqual({ L0: 5, L1: 0, L2: 1, L3: 1 });
    expect(summary.modelCalls).toBe(2);
    expect(summary.costUsd).toBeCloseTo(0.5);
    expect(summary.nodes[0]).toEqual({ nodeId: 'welcome', count: 2 });
  });

  it('ignores old per-answer rating data (stored before it was dropped)', () => {
    expect('ratings' in summary).toBe(false);
    expect('downConversations' in summary).toBe(false);
    expect(summary.typed.total).toBe(2);
  });

  it('lists typed texts that reached the fallback; counts actions and handoffs', () => {
    expect(summary.typed.total).toBe(2);
    expect(summary.typed.unmatched).toBe(1);
    expect(summary.typed.unmatchedTexts).toEqual([{ conversationId: 'b', at: turns[6]?.at, text: 'livraison en Belgique ?' }]);
    expect(summary.actions).toEqual(expect.arrayContaining([{ action: 'contactHuman', count: 1 }, { action: 'openCart', count: 1 }]));
    expect(summary.handoffConversations).toBe(1);
  });

  it('keeps the latest CSAT score per conversation', () => {
    expect(summary.csat).toEqual({ count: 1, average: 3, scores: { 1: 0, 2: 0, 3: 1 } });
    expect(summarizeChatTurns([]).csat).toEqual({ count: 0, average: null, scores: { 1: 0, 2: 0, 3: 0 } });
  });

  it('empty input, no fallback node: zeros, nothing unmatched', () => {
    const empty = summarizeChatTurns([]);
    expect(empty.conversations).toBe(0);
    expect(empty.nodes).toEqual([]);
    expect(summarizeChatTurns(turns).typed.unmatched).toBe(0);
  });
});
