// packages/features/ai/src/chatbot/__tests__/contract.test.ts
// Host contract: well-formedness, the mount check against a host's implementation, undeclared
// facts in the tree, stored-row parsing and the client router.

import { describe, expect, it, vi } from 'vitest';

import type { ChatHostContract, ChatTree } from '@donotdev/core';

import {
  assertChatHost,
  chatHandoffActions,
  findChatHostMismatches,
  validateChatContract,
} from '../contract';
import { createChatRouter } from '../route';
import {
  parseChatRelease,
  parseChatStoredTurn,
  parseChatTreeDocument,
} from '../stored';
import { validateTreeIssues } from '../validateTree';

const contract: ChatHostContract = {
  facts: [
    { name: 'proStatus', type: 'string', label: 'app:facts.proStatus' },
    { name: 'cartCount', type: 'number' },
  ],
  params: [{ name: 'minimum' }],
  actions: [{ name: 'openCart' }, { name: 'contactSupport', handoff: true }],
  lookups: [{ name: 'orders' }],
  cards: [{ name: 'order' }],
};

describe('validateChatContract', () => {
  it('accepts a well-formed contract', () => {
    expect(validateChatContract(contract)).toEqual([]);
  });

  it('flags duplicates and facts the bot sets itself', () => {
    const codes = (c: ChatHostContract) => validateChatContract(c).map((i) => i.code);
    expect(codes({ ...contract, actions: [{ name: 'a' }, { name: 'a' }] })).toEqual([
      'contractDuplicate',
    ]);
    for (const reserved of ['channel', 'visited:x', 'role', 'tier', 'signedIn']) {
      expect(
        codes({ ...contract, facts: [...contract.facts, { name: reserved, type: 'string' }] })
      ).toEqual(['contractReserved']);
    }
  });

  it('lists the actions flagged as a hand-off', () => {
    expect(chatHandoffActions(contract)).toEqual(['contactSupport']);
    expect(chatHandoffActions(undefined)).toEqual([]);
  });
});

describe('mount check', () => {
  const release = contract;
  const full = {
    facts: ['proStatus', 'cartCount', 'page'],
    params: ['minimum'],
    actions: ['openCart', 'contactSupport'],
    lookups: ['orders'],
    cards: ['order'],
  };

  it('a host implementing every name passes (extra names allowed)', () => {
    expect(findChatHostMismatches(release, full)).toEqual([]);
    expect(() => assertChatHost(release, full)).not.toThrow();
  });

  it('every missing name is reported, and the check throws', () => {
    const missing = findChatHostMismatches(release, {
      ...full,
      facts: ['proStatus'],
      lookups: [],
      cards: [],
    });
    expect(missing).toEqual(['facts: cartCount', 'lookups: orders', 'cards: order']);
    expect(() => assertChatHost(release, { ...full, actions: [] })).toThrow(/actions: openCart, actions: contactSupport/);
  });
});

describe('undeclared facts', () => {
  it('flags facts the contract does not declare; channel, visited:, role, tier and signedIn are the bot own', () => {
    const tree: ChatTree = {
      version: 1,
      roots: [
        { when: { fact: 'isPro', op: 'truthy' }, node: 'menu' },
        {
          when: {
            all: [
              { fact: 'role', op: 'eq', value: 'user' },
              { fact: 'tier', op: 'eq', value: 'pro' },
              { fact: 'signedIn', op: 'truthy' },
            ],
          },
          node: 'menu',
        },
        { node: 'menu' },
      ],
      nodes: {
        menu: {
          kind: 'menu',
          text: [{ key: 'a', when: { fact: 'channel', op: 'eq', value: 'web' } }],
          choices: [
            { id: 'x', label: { key: 'x' }, when: { fact: 'visited:menu', op: 'falsy' }, next: 'menu' },
            { id: 'y', label: { key: 'y' }, when: { not: { fact: 'orders', op: 'gt', value: 1 } }, next: 'menu' },
          ],
        },
      },
    };
    const issues = validateTreeIssues(tree, contract).filter((i) => i.code === 'undeclaredFact');
    expect(issues.map((i) => [i.nodeId ?? 'tree', i.params.fact])).toEqual([
      ['tree', 'isPro'],
      ['menu', 'orders'],
    ]);
    expect(validateTreeIssues(tree, { actions: [] })).toEqual([]);
  });
});

describe('stored rows', () => {
  const tree = { version: 1, roots: [{ node: 'a' }], nodes: { a: { kind: 'message', text: { key: 'a' } } } };

  it('parses a document, a release row and a turn row', () => {
    expect(
      parseChatTreeDocument({ tenantId: 'shop', namespace: 'chatbot', version: 2, tree, messages: { en: { a: 'A' } }, contract })
    ).toMatchObject({ version: 2, contract });
    const withNodes = { ...contract, nodes: ['a'] };
    expect(
      parseChatTreeDocument({ tenantId: 'shop', namespace: 'chatbot', version: 2, tree, messages: { en: { a: 'A' } }, contract: withNodes })
    ).toMatchObject({ contract: withNodes });
    expect(() =>
      parseChatTreeDocument({ tenantId: 'shop', namespace: 'chatbot', version: 2, tree, messages: { en: { a: 'A' } }, contract: { ...contract, nodes: [1] } })
    ).toThrow(/contract nodes/);
    expect(
      parseChatRelease({
        id: 'r1',
        status: 'available',
        tenantId: 'shop',
        version: '3',
        role: 'guest',
        tier: 'free',
        language: 'en',
        namespace: 'chatbot',
        tree,
        messages: { a: 'A' },
        contract,
        config: null,
      })
    ).toMatchObject({ version: 3, role: 'guest', tier: 'free', contract });
    expect(
      parseChatStoredTurn({
        conversationId: 'c1',
        tenantId: 'shop',
        treeVersion: 3,
        seq: 1,
        at: '2026-11-30T10:00:00.000Z',
        channel: 'web',
        actor: 'user',
        nodeId: 'a',
        level: 'L0',
        input: { choiceId: 'x' },
        outputs: null,
        cost: null,
        page: '/',
        language: 'en',
        role: 'guest',
        tier: 'free',
        entry: 'teaser',
        device: 'phone',
        ended: true,
        createdById: null,
      })
    ).toMatchObject({
      treeVersion: 3,
      userId: null,
      page: '/',
      input: { choiceId: 'x' },
      role: 'guest',
      tier: 'free',
      entry: 'teaser',
      device: 'phone',
      ended: true,
    });
  });

  it('keeps a stored CSAT rating with its comment', () => {
    const row = {
      conversationId: 'c1',
      tenantId: 'shop',
      seq: 4,
      at: '2026-11-30T10:00:00.000Z',
      channel: 'web',
      actor: 'user',
      nodeId: 'a',
      level: 'L0',
      createdById: null,
    };
    expect(
      parseChatStoredTurn({ ...row, input: { csat: { score: 1, comment: 'Wrong product' } } }).input
    ).toEqual({ csat: { score: 1, comment: 'Wrong product' } });
    expect(parseChatStoredTurn({ ...row, input: { csat: { score: 3 } } }).input).toEqual({
      csat: { score: 3 },
    });
  });

  it('a CSAT score off the 1-3 scale is a malformed row (the former 1-5 scale included)', () => {
    const row = {
      conversationId: 'c1',
      tenantId: 'shop',
      seq: 4,
      at: '2026-11-30T10:00:00.000Z',
      channel: 'web',
      actor: 'user',
      nodeId: 'a',
      level: 'L0',
      createdById: null,
    };
    for (const csat of [{ score: 5 }, { score: 0 }, { score: '2' }, {}, 'bad']) {
      expect(() => parseChatStoredTurn({ ...row, input: { csat } })).toThrow(/csat\.score/);
    }
  });

  it('a malformed row throws (never skipped)', () => {
    expect(() => parseChatTreeDocument({ tenantId: 'shop' })).toThrow(/malformed/);
    expect(() =>
      parseChatRelease({ tenantId: 'shop', version: 0, role: 'guest', tier: 'free', language: 'en', namespace: 'n', tree, messages: {}, contract: {} })
    ).toThrow(/version/);
    expect(() =>
      parseChatRelease({ tenantId: 'shop', version: 1, tier: 'free', language: 'en', namespace: 'n', tree, messages: {}, contract })
    ).toThrow(/role/);
    expect(() =>
      parseChatStoredTurn({ conversationId: 'c', tenantId: 's', seq: 1, at: '2026-11-30T10:00:00.000Z', channel: 'web', actor: 'user', nodeId: 'a', level: 'L0', device: 'tv' })
    ).toThrow(/device/);
    expect(() =>
      parseChatStoredTurn({ conversationId: 'c', tenantId: 's', seq: 1, at: 'x', channel: 'web', actor: 'user', nodeId: 'a', level: 'L0' })
    ).toThrow(/at must be a timestamp/);
  });
});

describe('createChatRouter', () => {
  const candidate = (id: string, key: string) => ({ id, intent: { key }, next: 'a' });
  const input = (candidates: ReturnType<typeof candidate>[]) => ({
    text: 'where is my order',
    candidates,
    facts: {},
    conversationId: 'c',
    tenant: { id: 'shop', namespace: 'chatbot', tree: { version: 1 as const, roots: [], nodes: {} } },
    signal: new AbortController().signal,
  });

  it('sends the candidates translated with the latest translate; no call without candidates', async () => {
    const call = vi.fn(async () => ({
      target: 'choice:menu:orders',
      cost: { provider: 'typesafe', model: 'jev', inputTokens: 10, outputTokens: 0, usd: 0 },
    }));
    let prefix = 'fr';
    const router = createChatRouter(call, () => (text) => `${prefix}:${text.key}`);
    expect(await router(input([]))).toEqual({ target: null });
    expect(call).not.toHaveBeenCalled();
    prefix = 'en';
    const result = await router(input([candidate('choice:menu:orders', 'menu.orders')]));
    expect(result.target).toBe('choice:menu:orders');
    expect(call).toHaveBeenCalledWith({
      text: 'where is my order',
      candidates: [{ id: 'choice:menu:orders', intent: 'en:menu.orders' }],
    });
  });
});
