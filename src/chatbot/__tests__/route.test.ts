import { describe, expect, it, vi } from 'vitest';
import { CHAT_ROUTE } from '@donotdev/core';
import type { ChatProposeResult, ChatRouteResult } from '@donotdev/core';

import { createChatProposer } from '../propose';
import { createChatRouter } from '../route';

const signal = new AbortController().signal;

describe('createChatRouter', () => {
  const input = {
    text: 'je vux des client',
    candidates: [{ id: 'intent:advise', intent: { key: 'advise' }, next: 'advise' }],
    facts: {},
    conversationId: 'c',
    tenant: { id: 't', namespace: 't', tree: { version: 1, welcome: {}, nodes: {} } },
    signal,
  } as const;

  it("passes the function's outcome through; no cost when no Jev call was made", async () => {
    const outOfScope = createChatRouter(
      async (): Promise<ChatRouteResult> => ({ target: CHAT_ROUTE.OUT_OF_SCOPE, confidence: 0.9, cost: null }),
      () => (text) => text.key
    );
    expect(await outOfScope(input)).toEqual({ target: 'outOfScope', confidence: 0.9 });
    const blocked = createChatRouter(
      async (): Promise<ChatRouteResult> => ({ target: CHAT_ROUTE.BLOCKED, confidence: null, cost: null }),
      () => (text) => text.key
    );
    expect(await blocked(input)).toEqual({ target: 'blocked', confidence: null });
  });

  it('sends only the text and the candidates (the reserved answers are the server\'s)', async () => {
    const call = vi.fn(async (): Promise<ChatRouteResult> => ({ target: 'abuse', confidence: 0.9, cost: null }));
    await createChatRouter(call, () => (text) => text.key)(input);
    expect(call).toHaveBeenCalledWith({
      text: 'je vux des client',
      candidates: [{ id: 'intent:advise', intent: 'advise' }],
    });
  });
});

describe('createChatProposer', () => {
  const answer: ChatProposeResult = {
    items: [{ id: 'p1', score: 4, card: { name: 'Serum' } }],
    group: { id: 'abib', label: 'Abib', card: { name: 'Abib' } },
    cost: null,
  };
  const sources = [
    { name: 'products', card: 'product', groupCard: 'brand' },
    { name: 'plain', card: 'product' },
  ];

  it("asks in the visitor's language, texts cut to the limit; cards of the contract source", async () => {
    const call = vi.fn(async () => answer);
    const proposer = createChatProposer(call, () => 'fr', sources);
    const result = await proposer({
      source: 'products',
      texts: ['x'.repeat(CHAT_ROUTE.TEXT_MAX + 5)],
      cut: 2,
      max: 3,
      signal,
    });
    expect(call).toHaveBeenCalledWith({
      source: 'products',
      texts: ['x'.repeat(CHAT_ROUTE.TEXT_MAX)],
      cut: 2,
      max: 3,
      language: 'fr',
    });
    expect(result).toEqual({
      card: 'product',
      items: [{ name: 'Serum' }],
      group: { label: 'Abib', card: 'brand', item: { name: 'Abib' } },
    });
  });

  it('no group card in the source: no group; an undeclared source fails loud', async () => {
    const proposer = createChatProposer(async () => answer, () => 'en', sources);
    expect((await proposer({ source: 'plain', texts: ['a'], cut: 2, max: 3, signal })).group).toBeNull();
    await expect(proposer({ source: 'other', texts: ['a'], cut: 2, max: 3, signal })).rejects.toThrow(
      /not in the contract/
    );
  });
});
