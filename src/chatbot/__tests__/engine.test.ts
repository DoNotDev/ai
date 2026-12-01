import { inspect } from 'node:util';

import { describe, it, expect, vi } from 'vitest';
import type {
  ChatNode,
  ChatTenant,
  ChatTree,
  ChatTurnRecord,
} from '@donotdev/core';

import { createChatEngine } from '../engine';
import type { ChatEngineConfig, ChatResolverResult } from '../types';

const t = (key: string) => ({ key });

function tenantOf(
  nodes: Record<string, ChatNode>,
  extra: Partial<ChatTree> = {}
): ChatTenant {
  return {
    id: 'shop',
    namespace: 'chat',
    tree: { version: 1, roots: [{ node: 'start' }], nodes, ...extra },
  };
}

function make(
  tenant: ChatTenant,
  over: Partial<ChatEngineConfig> = {}
) {
  const turns: ChatTurnRecord[] = [];
  let n = 0;
  let ms = 0;
  const engine = createChatEngine({
    tenant,
    facts: {},
    channel: 'web',
    conversationId: 'conv-1',
    onTurn: (turn) => turns.push(turn),
    createId: () => `id-${++n}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, ms++)),
    ...over,
  });
  return { engine, turns };
}

const lastOutputs = (e: ReturnType<typeof make>['engine']) => {
  const msgs = e.getState().messages;
  return msgs[msgs.length - 1]?.outputs;
};

describe('root selection', () => {
  const tenant = tenantOf(
    {
      pro: { kind: 'message', text: t('pro') },
      web: { kind: 'message', text: t('web') },
      voice: { kind: 'message', text: t('voice') },
      guest: { kind: 'message', text: t('guest') },
    },
    {
      roots: [
        { when: { fact: 'isPro', op: 'truthy' }, node: 'pro' },
        { when: { fact: 'channel', op: 'eq', value: 'voice' }, node: 'voice' },
        { when: { fact: 'channel', op: 'eq', value: 'web' }, node: 'web' },
        { node: 'guest' },
      ],
    }
  );

  it('picks by facts', async () => {
    const { engine } = make(tenant, { facts: { isPro: true } });
    await engine.start();
    expect(engine.getState().messages[0]?.nodeId).toBe('pro');
  });

  it('picks by channel fact', async () => {
    const web = make(tenant);
    await web.engine.start();
    expect(web.engine.getState().messages[0]?.nodeId).toBe('web');
    const voice = make(tenant, { channel: 'voice' });
    await voice.engine.start();
    expect(voice.engine.getState().messages[0]?.nodeId).toBe('voice');
  });

  it('throws when no root matches', async () => {
    const only = tenantOf(
      { a: { kind: 'message', text: t('a') } },
      { roots: [{ when: { fact: 'x', op: 'truthy' }, node: 'a' }] }
    );
    await expect(make(only).engine.start()).rejects.toThrow(/no root/);
  });

  it('start twice throws', async () => {
    const { engine } = make(tenant);
    await engine.start();
    await expect(engine.start()).rejects.toThrow(/already started/);
  });

  it('start(at) runs that node instead of the roots (a teaser topic)', async () => {
    const { engine } = make(tenant, { facts: { isPro: true } });
    await engine.start('guest');
    const state = engine.getState();
    expect(state.messages.map((m) => m.nodeId)).toEqual(['guest']);
  });

  it('start(at) on an unknown node takes the recovery exit (no crash)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine } = make(tenant);
    await engine.start('nope');
    expect(engine.getState()).toMatchObject({ status: 'ended', currentNodeId: '@recovery:end' });
    expect(lastOutputs(engine)).toEqual([{ type: 'text', text: { key: 'ai:chatbot.recovery.text' } }]);
    error.mockRestore();
  });
});

describe('message and menu', () => {
  const tenant = tenantOf({
    start: { kind: 'message', text: [t('hi'), t('how')], next: 'menu' },
    menu: {
      kind: 'menu',
      text: t('pick'),
      choices: [
        { id: 'orders', label: t('orders'), when: { fact: 'signedIn', op: 'truthy' }, next: 'ordersMsg' },
        { id: 'help', label: t('help'), next: 'helpMsg' },
      ],
    },
    ordersMsg: { kind: 'message', text: t('orders.body') },
    helpMsg: { kind: 'message', text: t('help.body') },
  });

  it('message chains to menu and waits', async () => {
    const { engine, turns } = make(tenant);
    await engine.start();
    const s = engine.getState();
    expect(s.status).toBe('waiting');
    expect(s.currentNodeId).toBe('menu');
    expect(s.messages).toHaveLength(2);
    expect(s.messages[0]?.outputs).toEqual([
      { type: 'text', text: t('hi') },
      { type: 'text', text: t('how') },
    ]);
    expect(turns.map((x) => x.nodeId)).toEqual(['start', 'menu']);
  });

  it('hides choices whose condition fails', async () => {
    const { engine } = make(tenant);
    await engine.start();
    const out = lastOutputs(engine);
    expect(out?.[1]).toEqual({
      type: 'choices',
      nodeId: 'menu',
      choices: [{ id: 'help', label: t('help') }],
    });
    await expect(engine.choose('orders')).rejects.toThrow(/not available/);
  });

  it('shows the choice when the condition holds, and setFacts updates guards', async () => {
    const { engine } = make(tenant, { facts: { signedIn: true } });
    await engine.start();
    await engine.choose('orders');
    expect(engine.getState().messages.at(-1)?.nodeId).toBe('ordersMsg');
  });

  // Regression (owner 2026-12-01, UAT): "Un autre profil" (shown while the cart was empty) did
  // nothing once a result card added a product: choose() re-checked its `when` with the new facts.
  it('a shown reply still works after the facts change; a reply never shown stays refused', async () => {
    const { engine } = make(tenant, { facts: { signedIn: true } });
    await engine.start();
    engine.setFacts({ signedIn: false });
    await engine.choose('orders');
    expect(engine.getState().messages.at(-1)?.nodeId).toBe('ordersMsg');

    const hidden = make(tenant);
    await hidden.engine.start();
    hidden.engine.setFacts({ signedIn: true });
    await expect(hidden.engine.choose('orders')).rejects.toThrow(/not available/);
  });

  it('choose with unknown id throws and keeps waiting', async () => {
    const { engine } = make(tenant);
    await engine.start();
    await expect(engine.choose('nope')).rejects.toThrow(/not available/);
    expect(engine.getState().status).toBe('waiting');
  });

  it('choose records a user message and turn before the bot continues', async () => {
    const { engine, turns } = make(tenant);
    await engine.start();
    await engine.choose('help');
    const s = engine.getState();
    expect(s.messages.map((m) => m.actor)).toEqual(['bot', 'bot', 'user', 'bot']);
    expect(s.messages[2]?.outputs).toEqual([{ type: 'text', text: t('help') }]);
    const user = turns.find((x) => x.actor === 'user');
    expect(user?.input).toEqual({ choiceId: 'help' });
    expect(user?.nodeId).toBe('menu');
    expect(s.status).toBe('ended');
  });

  it('choose throws when not waiting on a menu', async () => {
    const { engine } = make(tenant);
    await expect(engine.choose('help')).rejects.toThrow(/not waiting/);
  });

  it('menu with zero visible choices behaves like a message without next', async () => {
    const empty = tenantOf({
      start: {
        kind: 'menu',
        text: t('nothing'),
        choices: [{ id: 'a', label: t('a'), when: { fact: 'no', op: 'truthy' }, next: 'start' }],
      },
    });
    const { engine } = make(empty);
    await engine.start();
    expect(engine.getState().status).toBe('ended');
    expect(lastOutputs(engine)).toEqual([{ type: 'text', text: t('nothing') }]);
  });
});

describe('action', () => {
  const tenant = tenantOf({
    start: {
      kind: 'action',
      action: 'openCart',
      payload: { tab: 'items', n: 2 },
      text: t('opening'),
      next: 'done',
    },
    done: { kind: 'message', text: t('done') },
  });

  it('calls the handler with payload and context, emits action output', async () => {
    const handler = vi.fn();
    const { engine } = make(tenant, { actions: { openCart: handler }, facts: { a: 1 } });
    await engine.start();
    expect(handler).toHaveBeenCalledWith(
      { tab: 'items', n: 2 },
      { nodeId: 'start', facts: { a: 1, channel: 'web' }, conversationId: 'conv-1', channel: 'web' }
    );
    expect(engine.getState().messages[0]?.outputs).toEqual([
      { type: 'text', text: t('opening') },
      { type: 'action', action: 'openCart', payload: { tab: 'items', n: 2 } },
    ]);
    expect(engine.getState().messages).toHaveLength(2);
  });

  it('missing handler throws and ends the conversation', async () => {
    const { engine } = make(tenant);
    await expect(engine.start()).rejects.toThrow(/"openCart".*not registered/);
    expect(engine.getState().status).toBe('ended');
  });
});

describe('ask and resolve', () => {
  const nodes: Record<string, ChatNode> = {
    start: {
      kind: 'ask',
      text: t('need'),
      fields: [
        { id: 'kind', kind: 'single', label: t('kind'), required: true, options: [{ value: 'a', label: t('a') }, { value: 'b', label: t('b') }] },
        { id: 'tags', kind: 'multi', label: t('tags'), options: [{ value: 'x', label: t('x') }, { value: 'y', label: t('y') }] },
        { id: 'note', kind: 'text', label: t('note'), maxLength: 5 },
      ],
      submit: t('go'),
      next: 'res',
    },
    res: { kind: 'resolve', resolver: 'find', level: 'L2', pending: t('looking'), next: 'after', onError: 'err' },
    after: { kind: 'message', text: t('after') },
    other: { kind: 'message', text: t('other') },
    err: { kind: 'message', text: t('oops') },
  };
  const tenant = tenantOf(nodes);

  const ok: ChatResolverResult = { outputs: [{ type: 'cards', kind: 'product', items: [{ id: 1 }] }] };

  it('validates submit', async () => {
    const { engine } = make(tenant, { resolvers: { find: async () => ok } });
    await engine.start();
    await expect(engine.submit({})).rejects.toThrow(/"kind" is required/);
    await expect(engine.submit({ kind: 'z' })).rejects.toThrow(/one of its options/);
    await expect(engine.submit({ kind: 'a', tags: 'x' })).rejects.toThrow(/array/);
    await expect(engine.submit({ kind: 'a', tags: ['q'] })).rejects.toThrow(/array/);
    await expect(engine.submit({ kind: 'a', note: 'toolong' })).rejects.toThrow(/exceeds 5/);
    await expect(engine.submit({ kind: 'a', nope: 'x' })).rejects.toThrow(/unknown field/);
    expect(engine.getState().status).toBe('waiting');
  });

  it('stores answers, records them on the user turn, passes them to the resolver', async () => {
    const find = vi.fn(async () => ok);
    const { engine, turns } = make(tenant, { resolvers: { find } });
    await engine.start();
    await engine.submit({ kind: 'a', tags: ['x', 'y'], note: '  hi ' });
    expect(engine.getState().answers).toEqual({ start: { kind: 'a', tags: ['x', 'y'], note: 'hi' } });
    expect(find.mock.calls[0]?.[0].answers).toEqual({ start: { kind: 'a', tags: ['x', 'y'], note: 'hi' } });
    expect(find.mock.calls[0]?.[0].nodeId).toBe('res');
    expect(find.mock.calls[0]?.[0].facts).toEqual({ channel: 'web' });
    expect(find.mock.calls[0]?.[0].signal).toBeInstanceOf(AbortSignal);
    const user = turns.find((x) => x.actor === 'user');
    expect(user?.input?.answers).toEqual({ kind: 'a', tags: ['x', 'y'], note: 'hi' });
    expect(user?.outputs).toEqual([]);
  });

  it('shows pending, then replaces it (same message id) with the result', async () => {
    let release!: (r: ChatResolverResult) => void;
    const find = () => new Promise<ChatResolverResult>((res) => { release = res; });
    const { engine } = make(tenant, { resolvers: { find } });
    await engine.start();
    const p = engine.submit({ kind: 'a' });
    const s = engine.getState();
    expect(s.status).toBe('running');
    const pending = s.messages.at(-1);
    expect(pending?.outputs).toEqual([{ type: 'pending', text: t('looking') }]);
    release(ok);
    await p;
    const after = engine.getState();
    const replaced = after.messages.find((m) => m.id === pending?.id);
    expect(replaced?.outputs).toEqual(ok.outputs);
    expect(after.messages.at(-1)?.nodeId).toBe('after');
  });

  it('inputs while running throw', async () => {
    let release!: (r: ChatResolverResult) => void;
    const find = () => new Promise<ChatResolverResult>((res) => { release = res; });
    const { engine } = make(tenant, { resolvers: { find } });
    await engine.start();
    const p = engine.submit({ kind: 'a' });
    await expect(engine.submit({ kind: 'a' })).rejects.toThrow(/not waiting/);
    release(ok);
    await p;
  });

  it('resolver next overrides node next; level and cost go on the bot turn', async () => {
    const cost = { provider: 'p', model: 'm', inputTokens: 1, outputTokens: 2, usd: 0.01 };
    const { engine, turns } = make(tenant, {
      resolvers: { find: async () => ({ ...ok, next: 'other', level: 'L1', cost }) },
    });
    await engine.start();
    await engine.submit({ kind: 'a' });
    expect(engine.getState().messages.at(-1)?.nodeId).toBe('other');
    const resTurn = turns.find((x) => x.nodeId === 'res');
    expect(resTurn?.level).toBe('L1');
    expect(resTurn?.cost).toEqual(cost);
  });

  it('missing resolver throws', async () => {
    const { engine } = make(tenant);
    await engine.start();
    await expect(engine.submit({ kind: 'a' })).rejects.toThrow(/"find".*not registered/);
  });

  it('resolver throw runs onError; failed attempt is a turn with no outputs and no cost', async () => {
    const { engine, turns } = make(tenant, {
      resolvers: { find: async () => { throw new Error('boom'); } },
    });
    await engine.start();
    await engine.submit({ kind: 'a' });
    const s = engine.getState();
    expect(s.messages.at(-1)?.nodeId).toBe('err');
    expect(s.messages.some((m) => m.outputs.some((o) => o.type === 'pending'))).toBe(false);
    const failed = turns.find((x) => x.nodeId === 'res');
    expect(failed?.outputs).toEqual([]);
    expect(failed?.cost).toBeUndefined();
    expect(failed?.level).toBe('L2');
  });
});

describe('visited facts', () => {
  const tenant = tenantOf({
    start: {
      kind: 'menu',
      text: t('pick'),
      choices: [
        { id: 'about', label: t('about'), when: { fact: 'visited:about', op: 'falsy' }, next: 'about' },
        { id: 'signup', label: t('signup'), next: 'signupMsg' },
      ],
    },
    about: { kind: 'message', text: t('about.body'), next: 'start' },
    signupMsg: { kind: 'message', text: t('signup.body') },
  });
  const choiceIds = (e: ReturnType<typeof make>['engine']) => {
    const out = lastOutputs(e)?.find((o) => o.type === 'choices');
    return out && out.type === 'choices' ? out.choices.map((c) => c.id) : [];
  };

  it('hides a choice once its node ran, so menus do not loop', async () => {
    const { engine } = make(tenant);
    await engine.start();
    expect(choiceIds(engine)).toEqual(['about', 'signup']);
    await engine.choose('about');
    expect(choiceIds(engine)).toEqual(['signup']);
  });

  it('clears visited nodes on restart', async () => {
    const { engine } = make(tenant);
    await engine.start();
    await engine.choose('about');
    await engine.restart();
    expect(choiceIds(engine)).toEqual(['about', 'signup']);
  });
});

describe('restart', () => {
  const tenant = tenantOf({
    start: { kind: 'resolve', resolver: 'slow', level: 'L3', onError: 'start', next: 'done' },
    done: { kind: 'message', text: t('done') },
  });

  it('aborts a pending resolver, ignores its result, starts a new conversation', async () => {
    const resolvers: Array<(r: ChatResolverResult) => void> = [];
    const signals: AbortSignal[] = [];
    const slow = (input: { signal: AbortSignal }) => {
      signals.push(input.signal);
      return new Promise<ChatResolverResult>((res) => resolvers.push(res));
    };
    const { engine, turns } = make(tenant, { resolvers: { slow }, conversationId: undefined });
    const first = engine.start();
    const firstConv = engine.getState().conversationId;
    const second = engine.restart();
    expect(signals[0]?.aborted).toBe(true);
    expect(engine.getState().conversationId).not.toBe(firstConv);
    resolvers[0]?.({ outputs: [{ type: 'text', text: t('stale') }] });
    await first;
    expect(engine.getState().messages.some((m) => m.outputs.some((o) => o.type === 'text'))).toBe(false);
    expect(turns).toHaveLength(0);
    resolvers[1]?.({ outputs: [{ type: 'text', text: t('fresh') }] });
    await second;
    const s = engine.getState();
    expect(s.messages.map((m) => m.nodeId)).toEqual(['start', 'done']);
    expect(turns[0]?.seq).toBe(1);
    expect(turns.every((x) => x.conversationId === s.conversationId)).toBe(true);
  });

  it('aborted resolver that throws does not run onError', async () => {
    const rejects: Array<(e: Error) => void> = [];
    const slow = () => new Promise<ChatResolverResult>((_, rej) => { rejects.push(rej); });
    const errTenant = tenantOf({
      start: { kind: 'resolve', resolver: 'slow', level: 'L3', onError: 'err' },
      err: { kind: 'message', text: t('err') },
    });
    const { engine, turns } = make(errTenant, { resolvers: { slow } });
    const first = engine.start();
    const second = engine.restart();
    rejects[0]?.(new Error('aborted'));
    await first;
    expect(turns).toHaveLength(0);
    expect(engine.getState().messages.map((m) => m.nodeId)).toEqual(['start']);
    rejects[1]?.(new Error('real failure'));
    await second;
    expect(engine.getState().messages.map((m) => m.nodeId)).toEqual(['err']);
    expect(turns).toHaveLength(2);
  });

  it('clears messages and answers', async () => {
    const t2 = tenantOf({
      start: { kind: 'ask', fields: [{ id: 'q', kind: 'text', label: t('q'), maxLength: 5 }], submit: t('s'), next: 'start' },
    });
    const { engine } = make(t2);
    await engine.start();
    await engine.submit({ q: 'a' });
    await engine.restart();
    const s = engine.getState();
    expect(s.answers).toEqual({});
    expect(s.messages).toHaveLength(1);
  });
});

describe('typed text', () => {
  const nodes: Record<string, ChatNode> = {
    start: {
      kind: 'menu',
      text: t('pick'),
      choices: [
        { id: 'orders', label: t('orders'), intent: t('orders.intent'), next: 'ordersMsg' },
        { id: 'help', label: t('help'), next: 'helpMsg' },
      ],
    },
    ordersMsg: { kind: 'message', text: t('orders.body') },
    helpMsg: { kind: 'message', text: t('help.body') },
    shipping: { kind: 'message', text: t('shipping.body') },
    fallback: { kind: 'message', text: t('fallback.body') },
  };
  const tree: Partial<ChatTree> = {
    intents: [
      { id: 'shipping', intent: t('shipping.intent'), next: 'shipping' },
      { id: 'pro', intent: t('pro.intent'), when: { fact: 'isPro', op: 'truthy' }, next: 'shipping' },
    ],
    freeText: { when: { fact: 'signedIn', op: 'truthy' }, maxLength: 20, fallback: 'fallback' },
  };
  const tenant = tenantOf(nodes, tree);

  it('canType is false for guests, without a router, and while running', async () => {
    const router = vi.fn(async () => ({ target: null }));
    const guest = make(tenant, { router });
    await guest.engine.start();
    expect(guest.engine.getState().canType).toBe(false);
    await expect(guest.engine.type('hello')).rejects.toThrow(/not allowed/);
    expect(router).not.toHaveBeenCalled();

    const noRouter = make(tenant, { facts: { signedIn: true } });
    await noRouter.engine.start();
    expect(noRouter.engine.getState().canType).toBe(false);

    const member = make(tenant, { facts: { signedIn: true }, router });
    expect(member.engine.getState().canType).toBe(false);
    await member.engine.start();
    expect(member.engine.getState().canType).toBe(true);
  });

  it('setFacts recomputes canType and notifies', async () => {
    const { engine } = make(tenant, { router: async () => ({ target: null }) });
    await engine.start();
    const listener = vi.fn();
    engine.subscribe(listener);
    engine.setFacts({ signedIn: true });
    expect(listener).toHaveBeenCalled();
    expect(engine.getState().canType).toBe(true);
  });

  it('routes typed text to a menu choice, with candidates built from menu + holding intents', async () => {
    const router = vi.fn(async () => ({
      target: 'choice:start:orders',
      cost: { provider: 'p', model: 'm', inputTokens: 5, outputTokens: 1, usd: 0.001 },
    }));
    const { engine, turns } = make(tenant, { facts: { signedIn: true }, router });
    await engine.start();
    await engine.type('  where is my order ');
    const input = router.mock.calls[0]?.[0];
    expect(input?.text).toBe('where is my order');
    expect(input?.candidates).toEqual([
      { id: 'choice:start:orders', intent: t('orders.intent'), next: 'ordersMsg' },
      { id: 'choice:start:help', intent: t('help'), next: 'helpMsg' },
      { id: 'intent:shipping', intent: t('shipping.intent'), next: 'shipping' },
    ]);
    const s = engine.getState();
    expect(s.messages.find((m) => m.actor === 'user')?.outputs).toEqual([
      { type: 'userText', value: 'where is my order' },
    ]);
    expect(s.messages.at(-1)?.nodeId).toBe('ordersMsg');
    const user = turns.find((x) => x.actor === 'user');
    expect(user?.input).toEqual({ text: 'where is my order' });
    expect(user?.cost?.usd).toBe(0.001);
  });

  it('routes to a global intent; conditional intent appears when its fact holds', async () => {
    const router = vi.fn(async () => ({ target: 'intent:pro' }));
    const { engine } = make(tenant, { facts: { signedIn: true, isPro: true }, router });
    await engine.start();
    await engine.type('pro stuff');
    expect(router.mock.calls[0]?.[0].candidates.map((c) => c.id)).toContain('intent:pro');
    expect(engine.getState().messages.at(-1)?.nodeId).toBe('shipping');
  });

  it('router null or unknown target runs the fallback', async () => {
    for (const target of [null, 'intent:ghost']) {
      const { engine } = make(tenant, { facts: { signedIn: true }, router: async () => ({ target }) });
      await engine.start();
      await engine.type('??');
      expect(engine.getState().messages.at(-1)?.nodeId).toBe('fallback');
    }
  });

  it('empty text is a no-op; too long throws', async () => {
    const router = vi.fn(async () => ({ target: null }));
    const { engine } = make(tenant, { facts: { signedIn: true }, router });
    await engine.start();
    await engine.type('   ');
    expect(router).not.toHaveBeenCalled();
    await expect(engine.type('x'.repeat(21))).rejects.toThrow(/exceeds 20/);
    expect(engine.getState().status).toBe('waiting');
  });

  it('router failure rethrows and returns to waiting', async () => {
    const { engine } = make(tenant, {
      facts: { signedIn: true },
      router: async () => { throw new Error('router down'); },
    });
    await engine.start();
    await expect(engine.type('hi')).rejects.toThrow(/router down/);
    expect(engine.getState().status).toBe('waiting');
  });

  it('typed text works from a dead-end message (waiting when typing is allowed)', async () => {
    const t2 = tenantOf(
      { ...nodes, start: { kind: 'message', text: t('hello') } },
      tree
    );
    const { engine } = make(t2, { facts: { signedIn: true }, router: async () => ({ target: 'intent:shipping' }) });
    await engine.start();
    expect(engine.getState().status).toBe('waiting');
    await engine.type('ship');
    expect(engine.getState().messages.at(-1)?.nodeId).toBe('shipping');
  });
});

describe('turn records', () => {
  it('sequence, levels, tenant, channel, timestamps, costs', async () => {
    const tenant = tenantOf({
      start: { kind: 'message', text: t('hi'), next: 'menu', level: 'L1' },
      menu: { kind: 'menu', choices: [{ id: 'go', label: t('go'), next: 'res' }] },
      res: { kind: 'resolve', resolver: 'r', level: 'L3', onError: 'start' },
    });
    const cost = { provider: 'p', model: 'm', inputTokens: 1, outputTokens: 1, usd: 0.5 };
    const { engine, turns } = make(tenant, {
      channel: 'voice',
      resolvers: { r: async () => ({ outputs: [{ type: 'text', text: t('ans') }], cost }) },
    });
    await engine.start();
    await engine.choose('go');
    expect(turns.map((x) => x.seq)).toEqual([1, 2, 3, 4]);
    expect(turns.map((x) => [x.actor, x.nodeId, x.level])).toEqual([
      ['bot', 'start', 'L1'],
      ['bot', 'menu', 'L0'],
      ['user', 'menu', 'L0'],
      ['bot', 'res', 'L3'],
    ]);
    expect(turns.every((x) => x.tenantId === 'shop' && x.channel === 'voice' && x.conversationId === 'conv-1')).toBe(true);
    expect(turns[0]?.at).toBe('2026-01-01T00:00:01.000Z');
    expect(turns[3]?.cost).toEqual(cost);
    expect(turns[0]?.cost).toBeUndefined();
    expect(engine.getState().status).toBe('ended');
  });
});

describe('loop guard', () => {
  it('throws after maxSteps nodes in one run', async () => {
    const tenant = tenantOf({
      start: { kind: 'message', text: t('a'), next: 'b' },
      b: { kind: 'message', text: t('b'), next: 'start' },
    });
    const { engine } = make(tenant, { maxSteps: 5 });
    await expect(engine.start()).rejects.toThrow(/Chatbot tree loop/);
    expect(engine.getState().status).toBe('ended');
  });

});

describe('missing node: recovery exit, never a crash', () => {
  /** Logged lines (the framework error path, `handleError`) that report missing node `id`. */
  const reports = (spy: { mock: { calls: unknown[][] } }, id: string) =>
    spy.mock.calls.filter((call) => inspect(call, { depth: 6 }).includes(`no node "${id}"`));

  it('(c) no fallback, no hand-over: the polite message, then the end; reported once with bot, node and origin', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tenant = tenantOf({ start: { kind: 'message', text: t('a'), next: 'ghost' } });
    const { engine, turns } = make(tenant);
    await engine.start();
    expect(engine.getState()).toMatchObject({ status: 'ended', atEnd: true, currentNodeId: '@recovery:end' });
    expect(lastOutputs(engine)).toEqual([{ type: 'text', text: { key: 'ai:chatbot.recovery.text' } }]);
    expect(turns.at(-1)).toMatchObject({ actor: 'bot', nodeId: '@recovery:end', ended: true });
    const logged = reports(error, 'ghost');
    expect(logged).toHaveLength(1);
    expect(inspect(logged[0], { depth: 6 })).toContain('jump from next of "start"');
    expect(inspect(logged[0], { depth: 6 })).toContain('Chatbot "shop"');
    // The same missing node again (restart): not reported twice.
    await engine.restart();
    expect(reports(error, 'ghost')).toHaveLength(1);
    error.mockRestore();
  });

  it('(a) the typed-text fallback node runs when it exists', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tenant = tenantOf(
      {
        start: { kind: 'menu', text: t('pick'), choices: [{ id: 'x', label: t('x'), next: 'ghost' }] },
        fallback: { kind: 'message', text: t('sorry'), next: 'start' },
      },
      { freeText: { when: { fact: 'never', op: 'truthy' }, maxLength: 50, fallback: 'fallback' } }
    );
    const { engine } = make(tenant);
    await engine.start();
    await engine.choose('x');
    const texts = engine.getState().messages.flatMap((m) => m.outputs.flatMap((o) => (o.type === 'text' ? [o.text.key] : [])));
    expect(texts.slice(-2)).toEqual(['sorry', 'pick']);
    expect(engine.getState()).toMatchObject({ status: 'waiting', currentNodeId: 'start' });
    error.mockRestore();
  });

  it('(b) with a hand-over: the polite message and one reply button to it; picking it runs the action', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const contact = vi.fn();
    const tenant = tenantOf(
      { start: { kind: 'message', text: t('a'), next: 'ghost' } },
      // The fallback itself is missing: straight to the hand-over, no loop.
      { freeText: { when: { fact: 'never', op: 'truthy' }, maxLength: 50, fallback: 'ghost' } }
    );
    const { engine } = make(tenant, {
      actions: { contact },
      contactAction: { action: 'contact', label: t('ai:chatbot.recovery.contact') },
    });
    await engine.start();
    expect(engine.getState()).toMatchObject({ status: 'waiting', currentNodeId: '@recovery' });
    expect(lastOutputs(engine)).toEqual([
      { type: 'text', text: { key: 'ai:chatbot.recovery.text' } },
      {
        type: 'choices',
        nodeId: '@recovery',
        choices: [{ id: 'contact', label: { key: 'ai:chatbot.recovery.contact' } }],
      },
    ]);
    await engine.choose('contact');
    expect(contact).toHaveBeenCalledTimes(1);
    expect(engine.getState()).toMatchObject({ status: 'ended', atEnd: true });
    error.mockRestore();
  });

  it('a fallback whose chain jumps to a missing node again takes (b)/(c), never loops', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tenant = tenantOf(
      {
        start: { kind: 'message', text: t('a'), next: 'ghost' },
        fallback: { kind: 'message', text: t('sorry'), next: 'phantom' },
      },
      { freeText: { when: { fact: 'never', op: 'truthy' }, maxLength: 50, fallback: 'fallback' } }
    );
    const { engine } = make(tenant);
    await engine.start();
    expect(engine.getState()).toMatchObject({ status: 'ended', currentNodeId: '@recovery:end' });
    error.mockRestore();
  });
});

describe('getState / subscribe', () => {
  const tenant = tenantOf({
    start: { kind: 'menu', choices: [{ id: 'a', label: t('a'), next: 'start' }] },
  });

  it('same reference until something changes', async () => {
    const { engine } = make(tenant);
    const a = engine.getState();
    expect(engine.getState()).toBe(a);
    await engine.start();
    const b = engine.getState();
    expect(b).not.toBe(a);
    expect(engine.getState()).toBe(b);
  });

  it('subscribe notifies and unsubscribes', async () => {
    const { engine } = make(tenant);
    const listener = vi.fn();
    const off = engine.subscribe(listener);
    await engine.start();
    expect(listener).toHaveBeenCalled();
    const count = listener.mock.calls.length;
    off();
    engine.setFacts({ x: 1 });
    expect(listener.mock.calls.length).toBe(count);
  });
});

describe('resolver answers', () => {
  const tenant = tenantOf({
    start: { kind: 'resolve', resolver: 'find', level: 'L3', pending: t('looking'), next: 'bye', onError: 'bye' },
    bye: { kind: 'message', text: t('bye') },
  });

  it('an answer carries no rating: only the end rating exists', async () => {
    const { engine, turns } = make(tenant, {
      resolvers: { find: async () => ({ outputs: [{ type: 'text' as const, text: t('ans') }] }) },
    });
    await engine.start();
    expect(engine.getState().messages.some((m) => 'feedback' in m)).toBe(false);
    expect('rate' in engine).toBe(false);
    expect(turns.some((x) => x.input && 'feedback' in x.input)).toBe(false);
  });
});

describe('rating follow-ups and delivery', () => {
  const tenant = tenantOf({
    start: { kind: 'resolve', resolver: 'find', level: 'L3', onError: 'err', next: 'menu' },
    menu: { kind: 'menu', text: t('more'), choices: [{ id: 'again', label: t('again'), next: 'start' }] },
    err: { kind: 'message', text: t('err') },
  });
  const answer = { outputs: [{ type: 'text' as const, text: t('ans') }] };

  it('a visitor message is saved when its turn is: at once for a sync sink, on resolve for a promise, never on reject', async () => {
    const sync = make(tenant, { resolvers: { find: async () => answer } });
    await sync.engine.start();
    await sync.engine.choose('again');
    expect(sync.engine.getState().messages.find((m) => m.actor === 'user')?.saved).toBe(true);

    const pending: { resolve: () => void; reject: (e: Error) => void }[] = [];
    const later = make(tenant, {
      resolvers: { find: async () => answer },
      onTurn: (turn) =>
        turn.actor === 'user'
          ? new Promise<void>((resolve, reject) => pending.push({ resolve, reject }))
          : undefined,
    });
    await later.engine.start();
    await later.engine.choose('again');
    await later.engine.choose('again');
    const users = () => later.engine.getState().messages.filter((m) => m.actor === 'user');
    expect(users().map((m) => m.saved)).toEqual([undefined, undefined]);
    pending[0]?.resolve();
    pending[1]?.reject(new Error('rate limited'));
    await Promise.resolve();
    await Promise.resolve();
    expect(users().map((m) => m.saved)).toEqual([true, undefined]);
  });
});

describe('snapshot / restore', () => {
  const tenant = tenantOf({
    start: { kind: 'message', text: t('hi'), next: 'menu' },
    menu: { kind: 'menu', choices: [{ id: 'a', label: t('a'), next: 'done' }, { id: 'b', label: t('b'), when: { fact: 'visited:done', op: 'falsy' }, next: 'done' }] },
    done: { kind: 'message', text: t('done'), next: 'menu' },
  });

  it('no snapshot while idle; a settled conversation round-trips through JSON', async () => {
    const first = make(tenant);
    expect(first.engine.snapshot()).toBeNull();
    await first.engine.start();
    await first.engine.choose('a');
    const saved = JSON.parse(JSON.stringify(first.engine.snapshot()));
    expect(saved).toMatchObject({ version: 2, tenantId: 'shop', conversationId: 'conv-1', status: 'waiting', currentNodeId: 'menu' });
    expect(saved.treeFingerprint).toMatch(/^[0-9a-f]{8}$/);

    const second = make(tenant, { conversationId: 'other' });
    second.engine.restore(saved);
    const state = second.engine.getState();
    expect(state.conversationId).toBe('conv-1');
    expect(state.messages).toEqual(first.engine.getState().messages);
    expect(second.turns).toEqual([]);
    // visited facts survive: "b" stays hidden; numbering continues
    await expect(second.engine.choose('b')).rejects.toThrow(/not available/);
    await second.engine.choose('a');
    expect(second.turns[0]?.seq).toBe(saved.seq + 1);
  });

  it('refuses when not idle, another tenant, a changed tree, an unknown node or snapshot version', async () => {
    const { engine } = make(tenant);
    await engine.start();
    const saved = engine.snapshot();
    if (!saved) throw new Error('expected a snapshot');
    expect(() => engine.restore(saved)).toThrow(/only restore when idle/);
    expect(() => make(tenant).engine.restore({ ...saved, tenantId: 'x' })).toThrow(/belongs to tenant "x"/);
    expect(() => make(tenant).engine.restore({ ...saved, tenantId: 'shop', treeFingerprint: '00000000' })).toThrow(/another version of the tree/);
    const changed = tenantOf({ ...tenant.tree.nodes, extra: { kind: 'message', text: t('x') } });
    expect(() => make(changed).engine.restore(saved)).toThrow(/another version of the tree/);
    expect(() => make(tenant).engine.restore({ ...saved, version: 9 as 1 })).toThrow(/version 9/);
    expect(() => make(tenant).engine.restore({ ...saved, currentNodeId: 'ghost' })).toThrow(/no node "ghost"/);
    expect(make(tenant).engine.getState().status).toBe('idle');
  });
});

describe('typed messages cap', () => {
  const tenant = tenantOf(
    {
      start: { kind: 'menu', text: t('pick'), choices: [{ id: 'a', label: t('a'), next: 'msg' }] },
      msg: { kind: 'message', text: t('m') },
      fallback: { kind: 'message', text: t('f') },
    },
    { freeText: { when: { fact: 'channel', op: 'truthy' }, maxLength: 50, maxMessages: 2, fallback: 'fallback' } }
  );

  it('stops typing after maxMessages, keeps buttons, resets on restart', async () => {
    const router = vi.fn(async () => ({ target: null }));
    const { engine } = make(tenant, { router });
    await engine.start();
    await engine.type('one');
    expect(engine.getState().canType).toBe(true);
    await engine.type('two');
    expect(engine.getState()).toMatchObject({ canType: false, typingLimitReached: true });
    await expect(engine.type('three')).rejects.toThrow(/not waiting|not allowed/);
    expect(router).toHaveBeenCalledTimes(2);
    await engine.restart();
    expect(engine.getState()).toMatchObject({ canType: true, typingLimitReached: false });
  });
});

describe('conversation rating (CSAT) and atEnd', () => {
  const tenant = tenantOf({
    start: { kind: 'menu', text: t('pick'), choices: [{ id: 'bye', label: t('bye'), next: 'bye' }] },
    bye: { kind: 'message', text: t('bye') },
  });

  /** The engine's follow-up messages, as [actor, followUp kind, first text key]. */
  const followUps = (engine: ReturnType<typeof make>['engine']) =>
    engine
      .getState()
      .messages.filter((m) => m.actor === 'user' || m.followUp)
      .map((m) => {
        const first = m.outputs[0];
        return [
          m.actor,
          m.followUp?.kind ?? null,
          first?.type === 'text' ? first.text.key : first?.type === 'userText' ? first.value : null,
        ];
      });

  it('atEnd once a terminal node ran; the end rating is offered once, only with csat on', async () => {
    const off = make(tenant);
    await off.engine.start();
    await off.engine.choose('bye');
    expect(off.engine.getState()).toMatchObject({ status: 'ended', atEnd: true, csatStage: 'none' });
    expect(off.engine.getState().messages.some((m) => m.followUp)).toBe(false);

    const { engine } = make(tenant, { csat: true });
    expect(() => engine.rateConversation(3)).toThrow(/not started/);
    await engine.start();
    expect(engine.getState()).toMatchObject({ atEnd: false, csatStage: 'none' });
    await engine.choose('bye');
    expect(engine.getState()).toMatchObject({ atEnd: true, csat: null, csatStage: 'offered' });
    const last = engine.getState().messages.at(-1);
    expect(last).toMatchObject({
      actor: 'bot',
      nodeId: 'bye',
      followUp: { kind: 'csat' },
      outputs: [{ type: 'text', text: { key: 'ai:chatbot.csat.question' } }],
    });
    await engine.restart();
    expect(engine.getState()).toMatchObject({ csat: null, csatStage: 'none' });
  });

  it('a good score (3): the pick as the visitor message, a csat turn, thanks; no comment asked; once', async () => {
    const { engine, turns } = make(tenant, { csat: true });
    await engine.start();
    await engine.choose('bye');
    const before = turns.length;
    engine.rateConversation(3);
    expect(turns.slice(before).map((x) => [x.actor, x.nodeId, x.input?.csat])).toEqual([
      ['user', 'bye', { score: 3 }],
    ]);
    expect(followUps(engine).slice(-3)).toEqual([
      ['bot', 'csat', 'ai:chatbot.csat.question'],
      ['user', null, 'ai:chatbot.csat.scores.3'],
      ['bot', 'thanks', 'ai:chatbot.csat.thanks'],
    ]);
    expect(engine.getState()).toMatchObject({ csat: 3, csatStage: 'done' });
    expect(() => engine.rateConversation(1)).toThrow(/already rated/);
    expect(() => engine.rateConversation(3, 'late')).toThrow(/already rated/);
    expect(() => engine.skipCsatComment()).toThrow(/not asking/);
    expect(() => engine.rateConversation(9 as 3)).toThrow(/CSAT score/);
  });

  it('a poor score (1-2) asks what went wrong; the comment (trimmed) rides on a second csat turn, then thanks', async () => {
    const { engine, turns } = make(tenant, { csat: true });
    await engine.start();
    await engine.choose('bye');
    const before = turns.length;
    engine.rateConversation(1);
    expect(engine.getState()).toMatchObject({ csat: 1, csatStage: 'comment', csatComment: null });
    expect(followUps(engine).at(-1)).toEqual(['bot', 'csatComment', 'ai:chatbot.csat.commentQuestion']);
    expect(() => engine.rateConversation(2, 'other score')).toThrow(/already rated/);
    expect(() => engine.rateConversation(1, 'x'.repeat(501))).toThrow(/at most 500/);
    engine.rateConversation(1, '  Wrong product  ');
    expect(turns.slice(before).map((x) => x.input?.csat)).toEqual([
      { score: 1 },
      { score: 1, comment: 'Wrong product' },
    ]);
    expect(followUps(engine).slice(-2)).toEqual([
      ['user', null, 'Wrong product'],
      ['bot', 'thanks', 'ai:chatbot.csat.commentThanks'],
    ]);
    expect(engine.getState()).toMatchObject({ csatComment: 'Wrong product', csatStage: 'done' });
    expect(engine.snapshot()).toMatchObject({ csat: 1, csatComment: 'Wrong product', csatStage: 'done' });
  });

  it('skip after a poor score: thanks, no comment; a score with its comment in one call does both', async () => {
    const skipped = make(tenant, { csat: true });
    await skipped.engine.start();
    await skipped.engine.choose('bye');
    skipped.engine.rateConversation(2);
    skipped.engine.skipCsatComment();
    expect(skipped.engine.getState()).toMatchObject({ csat: 2, csatComment: null, csatStage: 'done' });
    expect(followUps(skipped.engine).at(-1)).toEqual(['bot', 'thanks', 'ai:chatbot.csat.thanks']);
    expect(() => skipped.engine.skipCsatComment()).toThrow(/not asking/);

    const headless = make(tenant);
    await headless.engine.start();
    await headless.engine.choose('bye');
    headless.engine.rateConversation(2, 'Too slow');
    expect(headless.turns.slice(-2).map((x) => x.input?.csat)).toEqual([
      { score: 2 },
      { score: 2, comment: 'Too slow' },
    ]);
    expect(headless.engine.getState()).toMatchObject({ csatComment: 'Too slow', csatStage: 'done' });
  });

  it('a hand-over action posts the end rating before it runs (once), even with a next step', async () => {
    const handover = tenantOf({
      start: { kind: 'menu', text: t('pick'), choices: [{ id: 'mail', label: t('mail'), next: 'mail' }] },
      mail: { kind: 'action', action: 'contact', next: 'start' },
    });
    const seen: unknown[] = [];
    const { engine } = make(handover, {
      csat: true,
      handoffActions: ['contact'],
      actions: {
        contact: () => {
          seen.push(engine.getState().messages.at(-1)?.followUp);
        },
      },
    });
    await engine.start();
    await engine.choose('mail');
    expect(seen).toEqual([{ kind: 'csat' }]);
    expect(engine.getState()).toMatchObject({ currentNodeId: 'start', atEnd: false, csatStage: 'offered' });
    await engine.choose('mail');
    expect(engine.getState().messages.filter((m) => m.followUp?.kind === 'csat')).toHaveLength(1);
  });

  it('a branch ending on a plain action (no hand-over) ends without the end rating', async () => {
    const nav = tenantOf({
      start: { kind: 'menu', text: t('pick'), choices: [{ id: 'login', label: t('login'), next: 'login' }] },
      login: { kind: 'action', action: 'openLogin' },
    });
    const { engine } = make(nav, { csat: true, actions: { openLogin: () => undefined } });
    await engine.start();
    await engine.choose('login');
    expect(engine.getState()).toMatchObject({ atEnd: true, csatStage: 'none' });
    expect(engine.getState().messages.some((m) => m.followUp)).toBe(false);
  });

  it('restore brings the score, the comment and the stage back', async () => {
    const first = make(tenant, { csat: true });
    await first.engine.start();
    await first.engine.choose('bye');
    first.engine.rateConversation(1);
    const saved = first.engine.snapshot();
    const second = make(tenant, { csat: true });
    second.engine.restore(JSON.parse(JSON.stringify(saved)));
    expect(second.engine.getState()).toMatchObject({ csat: 1, csatComment: null, csatStage: 'comment' });
    second.engine.rateConversation(1, 'Slow');
    expect(second.engine.getState()).toMatchObject({ csatComment: 'Slow', csatStage: 'done' });
  });

  it('a snapshot keeps the score and the typed count', async () => {
    const { engine } = make(tenant);
    await engine.start();
    await engine.choose('bye');
    engine.rateConversation(3);
    expect(engine.snapshot()).toMatchObject({ csat: 3, typed: 0 });
  });

  it('only the bot turn of a node that ends the conversation is marked ended', async () => {
    const { engine, turns } = make(tenant);
    await engine.start();
    await engine.choose('bye');
    expect(turns.map((x) => [x.actor, x.nodeId, x.ended])).toEqual([
      ['bot', 'start', undefined],
      ['user', 'start', undefined],
      ['bot', 'bye', true],
    ]);
  });

  it('a message that awaits typing is not the end: no rating until the typed question is answered', async () => {
    const typing = tenantOf(
      {
        start: { kind: 'menu', text: t('pick'), choices: [{ id: 'other', label: t('other'), next: 'other' }] },
        other: { kind: 'message', text: t('write'), awaitsTyping: true },
        answer: { kind: 'message', text: t('answer') },
        fallback: { kind: 'message', text: t('f') },
      },
      {
        intents: [{ id: 'answer', intent: t('answer.intent'), next: 'answer' }],
        freeText: { when: { fact: 'channel', op: 'truthy' }, maxLength: 50, fallback: 'fallback' },
      }
    );
    const { engine } = make(typing, { router: async () => ({ target: 'intent:answer' }) });
    await engine.start();
    await engine.choose('other');
    expect(engine.getState()).toMatchObject({ status: 'waiting', currentNodeId: 'other', canType: true, atEnd: false });
    await engine.type('a question');
    expect(engine.getState()).toMatchObject({ currentNodeId: 'answer', atEnd: true });
  });
});

describe('image and e-mail fields', () => {
  const tenant = tenantOf({
    start: {
      kind: 'ask',
      fields: [
        { id: 'photo', kind: 'image', label: t('photo'), accept: ['image/jpeg'], maxBytes: 1000, required: true },
        { id: 'email', kind: 'text', label: t('email'), maxLength: 100, format: 'email' },
      ],
      submit: t('send'),
      next: 'done',
    },
    done: { kind: 'message', text: t('done') },
  });

  it('accepts an image reference and a valid e-mail', async () => {
    const { engine } = make(tenant);
    await engine.start();
    await engine.submit({ photo: 'uploads/abc.jpg', email: ' pro@salon.fr ' });
    expect(engine.getState().answers.start).toEqual({ photo: 'uploads/abc.jpg', email: 'pro@salon.fr' });
  });

  it('refuses a malformed e-mail, an image reference too long or not a string', async () => {
    const bad = make(tenant);
    await bad.engine.start();
    await expect(bad.engine.submit({ photo: 'x', email: 'not an email' })).rejects.toThrow(/e-mail address/);
    await expect(bad.engine.submit({ photo: 'x'.repeat(2049) })).rejects.toThrow(/image reference/);
    await expect(bad.engine.submit({ photo: ['a'] })).rejects.toThrow(/image reference/);
  });
});

describe('prompt node (typed answer, no form)', () => {
  const tenant = tenantOf({
    start: { kind: 'menu', choices: [{ id: 'go', label: t('go'), next: 'ask' }] },
    ask: { kind: 'prompt', text: t('tell'), answer: 'clients', maxLength: 20, next: 'res' },
    res: { kind: 'resolve', resolver: 'r', level: 'L3', onError: 'start' },
  });

  it('opens typing on the prompt only (no freeText, no router); the message is its answer, never routed', async () => {
    const seen: unknown[] = [];
    const { engine, turns } = make(tenant, {
      resolvers: {
        r: async ({ answers }) => {
          seen.push(answers);
          return { outputs: [{ type: 'text', text: t('done') }] };
        },
      },
    });
    await engine.start();
    expect(engine.getState().canType).toBe(false);
    await engine.choose('go');
    expect(engine.getState().canType).toBe(true);
    await engine.type('  peaux sensibles  ');
    expect(seen).toEqual([{ ask: { clients: 'peaux sensibles' } }]);
    expect(engine.getState().answers).toEqual({ ask: { clients: 'peaux sensibles' } });
    const userTurn = turns.find((turn) => turn.actor === 'user' && turn.nodeId === 'ask');
    expect(userTurn?.input).toEqual({ text: 'peaux sensibles', answers: { clients: 'peaux sensibles' } });
    expect(engine.getState().messages.map((m) => m.actor)).toEqual(['bot', 'user', 'bot', 'user', 'bot']);
    expect(engine.getState().canType).toBe(false);
  });

  it('rejects an answer over maxLength and keeps waiting', async () => {
    const { engine } = make(tenant, { resolvers: { r: async () => ({ outputs: [] }) } });
    await engine.start();
    await engine.choose('go');
    await expect(engine.type('x'.repeat(21))).rejects.toThrow(/exceeds 20/);
    expect(engine.getState().status).toBe('waiting');
    expect(engine.getState().currentNodeId).toBe('ask');
  });
});

describe('conditional text lines', () => {
  const signedIn = { fact: 'signedIn', op: 'truthy' } as const;
  const tenant = tenantOf({
    start: {
      kind: 'message',
      text: [t('hi'), { key: 'pro', when: signedIn }, { key: 'guest', when: { fact: 'signedIn', op: 'falsy' } }],
      next: 'menu',
    },
    menu: {
      kind: 'menu',
      text: [{ key: 'menu.pro', when: signedIn }, t('menu.title')],
      choices: [{ id: 'a', label: t('a'), next: 'ask' }],
    },
    ask: {
      kind: 'ask',
      text: { key: 'ask.pro', when: signedIn },
      fields: [{ id: 'q', kind: 'text', label: t('q'), maxLength: 20 }],
      submit: t('go'),
      next: 'act',
    },
    act: { kind: 'action', action: 'open', text: { key: 'act.pro', when: signedIn }, next: 'prompt' },
    prompt: { kind: 'prompt', text: [{ key: 'prompt.pro', when: signedIn }, t('prompt')], answer: 'a', maxLength: 20, next: 'end' },
    end: { kind: 'message', text: t('end') },
  });
  const textKeys = (outputs: readonly { type: string; text?: { key: string } }[]) =>
    outputs.flatMap((o) => (o.type === 'text' && o.text ? [o.text.key] : []));

  it('leaves out lines whose condition is false, in every node kind, keeping node ids', async () => {
    const { engine, turns } = make(tenant, { actions: { open: () => {} } });
    await engine.start();
    await engine.choose('a');
    await engine.submit({ q: 'x' });
    const byNode = Object.fromEntries(
      turns.filter((turn) => turn.actor === 'bot').map((turn) => [turn.nodeId, textKeys(turn.outputs ?? [])])
    );
    expect(byNode).toEqual({
      start: ['hi', 'guest'],
      menu: ['menu.title'],
      ask: [],
      act: [],
      prompt: ['prompt'],
    });
  });

  it('shows them when the condition holds, without the condition in the output', async () => {
    const { engine } = make(tenant, { facts: { signedIn: true }, actions: { open: () => {} } });
    await engine.start();
    const [first] = engine.getState().messages;
    expect(first?.outputs).toEqual([
      { type: 'text', text: { key: 'hi' } },
      { type: 'text', text: { key: 'pro' } },
    ]);
    expect(engine.getState().messages[1]?.outputs[0]).toEqual({ type: 'text', text: { key: 'menu.pro' } });
  });
});

describe('tree version on turns', () => {
  const tenant = tenantOf({ start: { kind: 'menu', choices: [{ id: 'a', label: t('a'), next: 'end' }] }, end: { kind: 'message', text: t('end') } });

  it('copies the tenant tree version on every turn', async () => {
    const { engine, turns } = make({ ...tenant, treeVersion: 7 });
    await engine.start();
    await engine.choose('a');
    expect(turns.length).toBe(3);
    expect(turns.every((turn) => turn.treeVersion === 7)).toBe(true);
  });

  it('leaves it out for a code-defined tenant', async () => {
    const { engine, turns } = make(tenant);
    await engine.start();
    expect(turns.every((turn) => !('treeVersion' in turn))).toBe(true);
  });
});
