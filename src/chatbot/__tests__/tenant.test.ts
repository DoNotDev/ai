import { describe, it, expect } from 'vitest';
import type { ChatTenant } from '@donotdev/core';

import { mergeTenant } from '../tenant';

const base: ChatTenant = {
  id: 'base',
  namespace: 'chat',
  config: { tone: 'warm', limit: 3 },
  tree: {
    version: 1,
    roots: [{ node: 'a' }],
    nodes: {
      a: { kind: 'message', text: { key: 'a' }, next: 'b' },
      b: { kind: 'message', text: { key: 'b' } },
    },
    intents: [{ id: 'i', intent: { key: 'i' }, next: 'b' }],
    freeText: { when: { fact: 'signedIn', op: 'truthy' }, maxLength: 100, fallback: 'b' },
  },
};

describe('mergeTenant', () => {
  it('replaces same-id nodes, adds new ones, removes with null, keeps the rest', () => {
    const merged = mergeTenant(base, {
      id: 'client',
      nodes: {
        a: { kind: 'message', text: { key: 'a2' } },
        c: { kind: 'message', text: { key: 'c' } },
        b: null,
      },
    });
    expect(merged.tree.nodes['a']).toEqual({ kind: 'message', text: { key: 'a2' } });
    expect(merged.tree.nodes['c']).toBeDefined();
    expect(merged.tree.nodes['b']).toBeUndefined();
    expect(merged.id).toBe('client');
  });

  it('does not mutate the base', () => {
    mergeTenant(base, { id: 'x', nodes: { a: null }, config: { tone: 'dry' } });
    expect(base.tree.nodes['a']).toBeDefined();
    expect(base.config).toEqual({ tone: 'warm', limit: 3 });
  });

  it('replaces roots and intents when given, keeps them otherwise', () => {
    const kept = mergeTenant(base, { id: 'x' });
    expect(kept.tree.roots).toEqual(base.tree.roots);
    expect(kept.tree.intents).toEqual(base.tree.intents);
    const replaced = mergeTenant(base, {
      id: 'x',
      roots: [{ node: 'b' }],
      intents: [],
    });
    expect(replaced.tree.roots).toEqual([{ node: 'b' }]);
    expect(replaced.tree.intents).toEqual([]);
  });

  it('freeText: undefined keeps, null removes, value replaces', () => {
    expect(mergeTenant(base, { id: 'x' }).tree.freeText).toEqual(base.tree.freeText);
    expect(mergeTenant(base, { id: 'x', freeText: null }).tree.freeText).toBeUndefined();
    const ft = { when: { fact: 'p', op: 'truthy' as const }, maxLength: 10, fallback: 'a' };
    expect(mergeTenant(base, { id: 'x', freeText: ft }).tree.freeText).toEqual(ft);
  });

  it('shallow-merges config and overrides namespace', () => {
    const merged = mergeTenant(base, {
      id: 'x',
      namespace: 'client-chat',
      config: { tone: 'dry', extra: true },
    });
    expect(merged.config).toEqual({ tone: 'dry', limit: 3, extra: true });
    expect(merged.namespace).toBe('client-chat');
    expect(mergeTenant(base, { id: 'x' }).namespace).toBe('chat');
  });
});
