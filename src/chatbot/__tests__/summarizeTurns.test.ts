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
    // conversation a: typed text matched; the advice answer rated 👎 then 👍 (latest wins)
    turn('a', 1, { nodeId: 'welcome' }),
    turn('a', 3, { nodeId: 'advise', level: 'L3', cost }),
    turn('a', 2, { actor: 'user', nodeId: 'welcome', input: { text: 'conseil peau sèche' }, cost }),
    turn('a', 4, { actor: 'user', nodeId: 'advise', input: { rating: 'down', ratedSeq: 3 } }),
    turn('a', 5, { actor: 'user', nodeId: 'advise', input: { rating: 'up', ratedSeq: 3 } }),
    // conversation b: typed text out of scope (its step answered), handoff, a 👎 on orders, two former end ratings (not counted)
    turn('b', 1, { nodeId: 'welcome' }),
    turn('b', 2, { actor: 'user', nodeId: 'welcome', input: { text: 'livraison en Belgique ?' } }),
    turn('b', 3, { nodeId: '@outOfScope' }),
    turn('b', 4, { nodeId: 'orders', level: 'L2' }),
    turn('b', 5, { actor: 'user', nodeId: 'orders', input: { rating: 'down', ratedSeq: 4 } }),
    turn('b', 6, { nodeId: 'contact', outputs: action('contactHuman') }),
    turn('b', 7, { nodeId: 'cart', outputs: action('openCart') }),
    turn('b', 8, { actor: 'user', nodeId: 'cart', input: { csat: { score: 1 } } }),
    turn('b', 9, { actor: 'user', nodeId: 'cart', input: { csat: { score: 3 } } }),
  ];
  const summary = summarizeChatTurns(turns, { handoffActions: ['contactHuman'] });

  it('counts conversations, turns, levels, model calls and cost', () => {
    expect(summary.conversations).toBe(2);
    expect(summary.turns).toBe(14);
    expect(summary.botTurnsByLevel).toEqual({ L0: 5, L1: 0, L2: 1, L3: 1 });
    expect(summary.modelCalls).toBe(2);
    expect(summary.costUsd).toBeCloseTo(0.5);
    expect(summary.nodes[0]).toEqual({ nodeId: 'welcome', count: 2, up: 0, down: 0 });
  });

  it('counts a generate step\'s turns (shown or refused) at L3 with their model cost', () => {
    const generated = summarizeChatTurns([
      turn('g', 1, { nodeId: 'answer', level: 'L3', cost }),
      turn('g', 2, { nodeId: 'answer', level: 'L3', cost, input: { refused: 'no' } }),
    ]);
    expect(generated.botTurnsByLevel.L3).toBe(2);
    expect(generated.modelCalls).toBe(2);
    expect(generated.costUsd).toBeCloseTo(2 * cost.usd);
  });

  it('counts the latest rating of each rated answer, per step; former end ratings not counted', () => {
    expect(summary.ratings).toEqual({ up: 1, down: 1 });
    expect(summary.nodes.find((n) => n.nodeId === 'advise')).toEqual({ nodeId: 'advise', count: 1, up: 1, down: 0 });
    expect(summary.nodes.find((n) => n.nodeId === 'orders')).toEqual({ nodeId: 'orders', count: 1, up: 0, down: 1 });
    const cleared = summarizeChatTurns([
      turn('c', 1, { nodeId: 'x' }),
      turn('c', 2, { actor: 'user', nodeId: 'x', input: { rating: 'down', ratedSeq: 1 } }),
      turn('c', 3, { actor: 'user', nodeId: 'x', input: { rating: null, ratedSeq: 1 } }),
    ]);
    expect(cleared.ratings).toEqual({ up: 0, down: 0 });
  });

  it("a rating given in a later conversation counts on the earlier conversation's answer, latest wins (D8)", () => {
    const later = summarizeChatTurns([
      turn('v1', 1, { nodeId: 'advise' }),
      turn('v1', 2, { actor: 'user', nodeId: 'advise', input: { rating: 'up', ratedSeq: 1 } }),
      turn('v2', 1, { nodeId: 'welcome' }),
      turn('v2', 2, { actor: 'user', nodeId: 'advise', input: { rating: 'down', ratedSeq: 1, ratedConversationId: 'v1' } }),
    ]);
    expect(later.ratings).toEqual({ up: 0, down: 1 });
    expect(later.nodes.find((n) => n.nodeId === 'advise')).toMatchObject({ up: 0, down: 1 });
  });

  it('lists typed texts the bot had no answer for (answered by @outOfScope or @unclear); counts actions and handoffs', () => {
    expect(summary.typed.total).toBe(2);
    expect(summary.typed.unmatched).toBe(1);
    expect(summary.typed.unmatchedTexts).toEqual([{ conversationId: 'b', at: turns[6]?.at, text: 'livraison en Belgique ?' }]);
    expect(summary.actions).toEqual(expect.arrayContaining([{ action: 'contactHuman', count: 1 }, { action: 'openCart', count: 1 }]));
    expect(summary.handoffConversations).toBe(1);
    const monkey = summarizeChatTurns([
      turn('m', 1, { nodeId: 'welcome' }),
      turn('m', 2, { actor: 'user', nodeId: 'welcome', input: { text: 'qsdfqsdf' } }),
      turn('m', 3, { nodeId: '@unclear' }),
      turn('m', 4, { actor: 'user', nodeId: 'welcome', input: { text: 'merci' } }),
      turn('m', 5, { nodeId: '@thanks' }),
    ]);
    expect(monkey.typed).toMatchObject({ total: 2, unmatched: 1 });
    expect(monkey.typed.unmatchedTexts.map((u) => u.text)).toEqual(['qsdfqsdf']);
  });

  it('empty input: zeros, nothing unmatched', () => {
    const empty = summarizeChatTurns([]);
    expect(empty.conversations).toBe(0);
    expect(empty.nodes).toEqual([]);
    expect(empty.typed.unmatched).toBe(0);
  });
});
