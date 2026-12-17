// packages/features/ai/src/chatbot/store/__tests__/store.test.ts

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CapabilityCall,
  CapabilityCard,
  CapabilityResult,
  ChatPastConversation,
  ChatRating,
  ChatTurn,
  ListRequest,
  ListResult,
  RouteRequest,
  RouteResult,
} from '@donotdev/core';
import { DoNotDevError, FEATURE_STATUS } from '@donotdev/core';

import { getPaceDelay } from '../../react/helpers';
import { chatbotRuntimeOf } from '../createStore';
import { useChatbotStore } from '../store';
import type { ChatbotState, ChatbotTransport } from '../types';

/** The store's storage key. */
const KEY = 'dndev-ai-chatbot-v3';

/** A server refusal as the callable provider throws it; without a code, no server answered. */
const refused = (serverCode?: string) =>
  new DoNotDevError('refused', 'unknown', serverCode ? { details: { serverCode } } : {});

/**
 * A page reload: the store back to its first state, then hydrated from what storage held (the
 * reset itself is a write, so the stored copy is put back before hydrating).
 */
const reload = () => {
  const stored = window.localStorage.getItem(KEY);
  useChatbotStore.setState(useChatbotStore.getInitialState(), true);
  if (stored === null) window.localStorage.removeItem(KEY);
  else window.localStorage.setItem(KEY, stored);
  // why: persist attaches its API at runtime; the bound store's type does not name it
  return (useChatbotStore as unknown as { persist: { rehydrate(): Promise<void> } }).persist.rehydrate();
};

beforeEach(async () => {
  window.localStorage.clear();
  await reload();
});

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const problem: CapabilityCard = {
  name: 'problem',
  title: 'Report a problem',
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', title: 'What happened?' },
      kind: { type: 'string', title: 'Kind', oneOf: [{ const: 'damaged', title: 'Damaged' }, { const: 'missing', title: 'Missing' }] },
      email: { type: 'string', format: 'email', title: 'E-mail' },
      note: { type: 'string', title: 'Note' },
    },
    required: ['text', 'kind', 'email'],
  },
  annotations: WRITE,
  fill: { text: 'message' },
  doneText: 'Received',
};
const search: CapabilityCard = {
  name: 'search',
  title: 'Search',
  inputSchema: { type: 'object', properties: { query: { type: 'string' }, brand: { type: 'string' } }, required: ['query'] },
  annotations: READ,
  fill: { query: 'message' },
};
const answer: CapabilityCard = {
  name: 'answer',
  title: 'Ask',
  inputSchema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
  annotations: READ,
  fill: { question: 'history' },
};
const bug: CapabilityCard = {
  name: 'bug',
  title: 'Report a bug',
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string' }, page: { type: 'string' }, appVersion: { type: 'string' } },
    required: ['text', 'page'],
  },
  annotations: WRITE,
  fill: { page: 'page', appVersion: 'appVersion' },
};
const openCart: CapabilityCard = {
  name: 'openCart',
  title: 'Open the cart',
  inputSchema: { type: 'object', properties: {} },
  annotations: READ,
  fill: {},
  browser: true,
};
const contact: CapabilityCard = {
  name: 'contact',
  title: 'Contact us',
  inputSchema: { type: 'object', properties: {} },
  annotations: READ,
  fill: {},
};

function listOf(contextId: string, extra?: Partial<ListResult>): ListResult {
  return {
    contextId,
    capabilities: [problem, search, answer, bug, openCart, contact],
    welcome: { text: 'Hello', actions: [{ name: 'problem' }] },
    typing: true,
    settings: { invalidAnswerLimit: 3, textMax: 300, historyItemsMax: 3, historyTextMax: 10 },
    ...extra,
  };
}

const complete = (structuredContent: unknown = { text: 'done' }): CapabilityResult => ({
  resultType: 'complete',
  structuredContent,
});

/** The singleton configured with a fake transport (the state is reset before each test). */
async function setup(o?: {
  list?: (r: ListRequest) => Promise<ListResult>;
  route?: (r: RouteRequest) => Promise<RouteResult>;
  call?: (name: string, body: CapabilityCall, key?: string) => Promise<CapabilityResult>;
  realUuid?: true;
}) {
  const lists: ListRequest[] = [];
  const routes: RouteRequest[] = [];
  const calls: { name: string; body: CapabilityCall; key: string | undefined }[] = [];
  const transport: ChatbotTransport = {
    list: async (r) => {
      lists.push(r);
      return o?.list ? o.list(r) : listOf(r.contextId ?? 'ctx-1');
    },
    route: async (r) => {
      routes.push(r);
      return o?.route ? o.route(r) : { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true };
    },
    call: async (name, body, key) => {
      calls.push({ name, body, key });
      return o?.call ? o.call(name, body, key) : complete();
    },
    upload: async () => undefined,
  };
  let n = 0;
  const openCartHandler = vi.fn();
  const store = useChatbotStore;
  store.getState().configure({
    transport,
    language: () => 'fr',
    context: () => ({ page: '/cart', appVersion: '1.2.3' }),
    browser: (name) => (name === 'openCart' ? openCartHandler : undefined),
    ...(o?.realUuid ? {} : { uuid: () => `id-${++n}` }),
    now: () => new Date('2026-12-09T10:00:00Z'),
  });
  return { store, lists, routes, calls, openCartHandler, s: () => store.getState() };
}

/** The store builds its view once the state settled (one microtask): what the visitor sees now. */
const settled = () => new Promise<void>((resolve) => queueMicrotask(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Routes the problem capability from typed text, then answers its steps up to the summary. */
async function toSummary(t: Awaited<ReturnType<typeof setup>>) {
  await t.s().open();
  await t.s().send('my parcel is damaged');
  await t.s().choose({ kind: 'option', value: 'damaged' });
  await t.s().send('a@b.co');
}

describe('open', () => {
  it('fetches the list, keeps its context and shows its welcome', async () => {
    const t = await setup();
    await t.s().open();
    expect(t.lists).toEqual([{ contextId: null, language: 'fr' }]);
    expect(t.s()).toMatchObject({ status: 'ready', contextId: 'ctx-1', busy: false });
    expect(t.s().messages).toMatchObject([{ actor: 'bot', text: 'Hello', actions: [{ name: 'problem' }] }]);
  });

  it("the launcher's hint opens an empty conversation and is its opening: no welcome; never a server turn, never on a live one", async () => {
    const t = await setup();
    await t.s().open({ text: 'Need help?' });
    expect(t.s().messages).toMatchObject([{ actor: 'bot', text: 'Need help?', hint: true }]);
    expect(t.calls).toEqual([]);
    await t.s().open({ text: 'Need help?' });
    expect(t.s().messages).toHaveLength(1);
    // a list read (language change) keeps the hint alone, still no welcome
    await t.s().open();
    expect(t.s().messages).toMatchObject([{ text: 'Need help?', hint: true }]);
  });

  it("the hint's buttons are kept, titled from the list when untitled, and the welcome never replaces them", async () => {
    const t = await setup();
    await t.s().open({ text: 'Need help?', actions: [{ name: 'problem' }, { name: 'search', title: 'Find' }] });
    expect(t.s().messages).toMatchObject([
      {
        text: 'Need help?',
        hint: true,
        actions: [{ name: 'problem', title: 'Report a problem' }, { name: 'search', title: 'Find' }],
      },
    ]);
    expect(t.s().messages).toHaveLength(1);
  });

  it("a hint does not survive « New »: the welcome", async () => {
    const t = await setup();
    await t.s().open({ text: 'Need help?' });
    await t.s().restart();
    expect(t.s().messages).toMatchObject([{ text: 'Hello', actions: [{ name: 'problem' }] }]);
    expect(t.s().messages.some((m) => m.hint)).toBe(false);
  });

  it('a welcome the visitor has not acted on follows each list (its language), in its place; once they act it stays', async () => {
    let language = 'en';
    const t = await setup({
      list: async (r) => listOf(r.contextId ?? 'ctx-1', { welcome: { text: language === 'fr' ? 'Bonjour' : 'Hello', actions: [] } }),
    });
    await t.s().open();
    const [welcome] = t.s().messages;
    language = 'fr';
    await t.s().open();
    expect(t.s().messages).toMatchObject([{ id: welcome?.id, at: welcome?.at, text: 'Bonjour' }]);
    await t.s().send('blah');
    language = 'en';
    await t.s().open();
    expect(t.s().messages.map((m) => m.text)).toEqual(['Bonjour', 'blah', 'Sorry?']);
  });

  it('a failing list leaves the store in error', async () => {
    const t = await setup({ list: async () => { throw refused(); } });
    await t.s().open();
    expect(t.s().status).toBe('error');
  });

  it('a failing re-read keeps the list already read (after a call, on reopen)', async () => {
    let down = false;
    const t = await setup({
      list: async (r) => {
        if (down) throw refused();
        return listOf(r.contextId ?? 'ctx-1');
      },
    });
    await t.s().open();
    down = true;
    await t.s().open();
    expect(t.s()).toMatchObject({ status: 'ready', contextId: 'ctx-1' });
    expect(t.s().list).not.toBeNull();
  });
});

describe('the first list is read in the background, before the window opens (owner 2026-12-16)', () => {
  const welcomeOnly = (r: ListRequest) => listOf(r.contextId ?? 'ctx-1');

  it("a guest's, once the session says nobody is signed in: read once, the launcher usable and nothing unread meanwhile", async () => {
    const list = deferred<ListResult>();
    const { store, lists, s } = await setup({ list: () => list.promise });
    const reading = s().setUser(null);
    // the effect run twice (React's strict mode): one read
    void s().setUser(null);
    expect(lists).toHaveLength(1);
    expect(s()).toMatchObject({ busy: true, reloading: false, opened: false });
    list.resolve(listOf('ctx-1'));
    await reading;
    await settled();
    expect(s().messages).toHaveLength(1);
    expect(chatbotRuntimeOf(store).select(s(), 'unread')).toBe(0);
  });

  it('the first opening shows it at once, nothing read again; a reopening reads it again', async () => {
    const { lists, s } = await setup({ list: async (r) => welcomeOnly(r) });
    await s().setUser(null);
    await settled();
    const { view } = s();
    const opening = s().open();
    expect(s().busy).toBe(false);
    await opening;
    expect(lists).toHaveLength(1);
    expect(s().view).toBe(view);
    s().close();
    await s().open();
    expect(lists).toHaveLength(2);
  });

  it('it failed: the opening reads it again', async () => {
    let down = true;
    const { lists, s } = await setup({
      list: async (r) => {
        if (down) throw new DoNotDevError('crashed', 'unknown');
        return welcomeOnly(r);
      },
    });
    await s().setUser(null);
    expect(s().status).toBe(FEATURE_STATUS.ERROR);
    down = false;
    await s().open();
    expect(lists).toHaveLength(2);
    expect(s().status).toBe(FEATURE_STATUS.READY);
  });

  it('the hint takes the place of the welcome read before it, or of the one still on its way', async () => {
    const early = await setup({ list: async (r) => welcomeOnly(r) });
    await early.s().setUser(null);
    await early.s().open({ text: 'Need help?' });
    expect(early.s().messages.map((m) => m.text)).toEqual(['Need help?']);
    expect(early.lists).toHaveLength(1);

    useChatbotStore.setState(useChatbotStore.getInitialState(), true);
    const list = deferred<ListResult>();
    const { lists, s } = await setup({ list: () => list.promise });
    const reading = s().setUser(null);
    await s().open({ text: 'Need help?' });
    list.resolve(listOf('ctx-1'));
    await reading;
    expect(s().messages.map((m) => m.text)).toEqual(['Need help?']);
    expect(lists).toHaveLength(1);
  });

  it('another tab emptied the conversation (« New »): the first opening reads the welcome again', async () => {
    const { store, lists, s } = await setup({ list: async (r) => welcomeOnly(r) });
    await s().setUser(null);
    store.setState({ messages: [] });
    await s().open();
    expect(lists).toHaveLength(2);
    expect(s().messages).toHaveLength(1);
  });

  it("another tab signed the visitor out (the stored id already changed): their list is not the next visitor's", async () => {
    const { store, lists, s } = await setup({ list: async (r) => welcomeOnly(r) });
    await s().setUser('u1');
    store.setState({ userId: null, messages: [] });
    await s().setUser(null);
    expect(lists).toHaveLength(2);
    expect(lists[1]).not.toHaveProperty('resume');
    expect(s().messages).toHaveLength(1);
  });
});

describe('routing', () => {
  it('a routed browser capability is only shown as a button; the press runs it', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'openCart', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('open my cart');
    expect(t.openCartHandler).not.toHaveBeenCalled();
    expect(t.calls).toEqual([]);
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', actions: [{ name: 'openCart' }] });
    await t.s().choose({ kind: 'action', action: { name: 'openCart' } });
    expect(t.openCartHandler).toHaveBeenCalledOnce();
  });

  it('a routed writing capability starts steps and sends nothing', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('my parcel is damaged');
    expect(t.calls).toEqual([]);
    expect(t.s().flow).toMatchObject({
      capability: 'problem',
      arguments: { text: 'my parcel is damaged' },
      at: 1,
      key: null,
    });
    expect(t.s().flow?.steps[1]?.field).toBe('kind');
  });

  it('a routed read-only capability with its required fields filled is called at once', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('vitamin C serum');
    expect(t.calls).toEqual([
      { name: 'search', body: { contextId: 'ctx-1', language: 'fr', arguments: { query: 'vitamin C serum' } }, key: undefined },
    ]);
    expect(t.s().flow).toBeNull();
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', capability: 'search', content: { text: 'done' } });
  });

  it('a pressed read-only button with every field filled asks no step while its call runs; a reload drops that call', async () => {
    const gate = deferred<CapabilityResult>();
    const t = await setup({ call: () => gate.promise });
    await t.s().open();
    const pressing = t.s().choose({ kind: 'action', action: { name: 'search', arguments: { query: 'serum' } } });
    await settled();
    // owner 2026-12-10: nothing but the typing dots until the answer is ready (UAT flashed the filled field as a step)
    expect(t.s().flow).toBeNull();
    expect(t.s().view.loading).toBe(true);
    expect(t.s().view.messages.some((m) => m.live?.step)).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '{}').state.flow).toBeNull();
    gate.resolve(complete());
    await pressing;
    expect(t.s().flow).toBeNull();
  });

  it('router outcomes are shown as given, typing follows the server', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'blocked', text: 'Blocked.', actions: [{ name: 'contact' }], typing: false }),
    });
    await t.s().open();
    await t.s().send('!!!');
    expect(t.s().messages.at(-1)).toMatchObject({ text: 'Blocked.', actions: [{ name: 'contact' }] });
    expect(t.s().list?.typing).toBe(false);
  });

  it('client fills: page and app version from the host', async () => {
    const t = await setup();
    await t.s().open();
    await t.s().choose({ kind: 'action', action: { name: 'bug', title: 'Something is broken' } });
    expect(t.s().flow).toMatchObject({ arguments: { page: '/cart', appVersion: '1.2.3' }, at: 0 });
  });
});

describe('flow', () => {
  it('typed text in a flow is the step\'s answer, never routed', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('my parcel is damaged');
    await t.s().send('missing');
    await t.s().send('hello, can you route this?');
    expect(t.routes).toHaveLength(1);
    expect(t.s().flow).toMatchObject({ arguments: { kind: 'missing' }, at: 2 });
    expect(t.s().flow?.steps[2]?.invalid).toBe('format');
  });

  it('[Annuler] ends the flow at every step and at the summary, nothing sent', async () => {
    for (const answers of [0, 1, 2]) {
      const t = await setup({ route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }) });
      await t.s().open();
      await t.s().send('my parcel is damaged');
      const script = [
        () => t.s().choose({ kind: 'option', value: 'damaged' }),
        () => t.s().send('a@b.co'),
      ];
      for (const step of script.slice(0, answers)) await step();
      expect(t.s().flow).not.toBeNull();
      t.s().cancel();
      expect(t.s().flow).toBeNull();
      expect(t.calls).toEqual([]);
    }
  });

  it('a writing flow ends on a summary; the pencil reopens one step then returns to the summary', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }) });
    await toSummary(t);
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { text: 'my parcel is damaged', kind: 'damaged', email: 'a@b.co' } });
    await t.s().edit('text');
    expect(t.s().flow?.at).toBe(0);
    await t.s().send('two items missing');
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { text: 'two items missing', email: 'a@b.co' } });
    expect(t.calls).toEqual([]);
  });

  it('one UUIDv4 key per [Envoyer] press; an optional field is never asked up front', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }) });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.body.arguments).toEqual({ text: 'my parcel is damaged', kind: 'damaged', email: 'a@b.co' });
    const key = t.calls[0]?.key;
    expect(key).toMatch(/^id-\d+$/);
    expect(t.s().flow).toBeNull();
    expect(t.s().messages.at(-1)).toMatchObject({ capability: 'problem', text: 'Received' });
    // a second report is a second press: a new key
    await t.s().choose({ kind: 'action', action: { name: 'problem' } });
    await t.s().send('broken lid');
    await t.s().choose({ kind: 'option', value: 'damaged' });
    await t.s().send('a@b.co');
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[1]?.key).toBeDefined();
    expect(t.calls[1]?.key).not.toBe(key);
  });

  it('the default key is a UUIDv4', async () => {
    const t = await setup({ realUuid: true, route: async () => ({ outcome: 'capability', name: 'bug', confidence: 1 }) });
    const store = t.store;
    await store.getState().open();
    await store.getState().send('the page will not load');
    await store.getState().send('blank page'); // the text step
    expect(store.getState().flow).toMatchObject({ at: 'summary', arguments: { text: 'blank page', page: '/cart' } });
    await store.getState().choose({ kind: 'submit' });
    const calls = t.calls.map((c) => c.key);
    expect(calls[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('a failure keeps the summary; the next press retries with the same key', async () => {
    let fail = true;
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => {
        if (fail) throw refused();
        return complete();
      },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow).toMatchObject({ at: 'summary' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'network' });
    fail = false;
    await t.s().choose({ kind: 'submit' });
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]?.key).toBe(t.calls[0]?.key);
    expect(t.s().flow).toBeNull();
  });

  it('a server error (500) keeps the key for every next press; editing an answer drops it', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused('internal'); },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    await t.s().choose({ kind: 'submit' });
    await t.s().choose({ kind: 'submit' });
    expect(t.calls).toHaveLength(3);
    expect(new Set(t.calls.map((c) => c.key)).size).toBe(1);
    // another input is another request: a new key
    await t.s().edit('text');
    expect(t.s().flow).toMatchObject({ at: 0, key: null });
    await t.s().send('two items missing');
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[3]?.key).not.toBe(t.calls[0]?.key);
  });

  it('[Envoyer] is refused while its call runs: one call per press', async () => {
    let answer!: (r: CapabilityResult) => void;
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: () => new Promise((resolve) => (answer = resolve)),
    });
    await toSummary(t);
    const first = t.s().choose({ kind: 'submit' });
    expect(t.s().busy).toBe(true);
    await t.s().choose({ kind: 'submit' });
    expect(t.calls).toHaveLength(1);
    answer(complete());
    await first;
    expect(t.s().busy).toBe(false);
  });

  it('a completed write closes its send: its result is marked followUp and keeps its follow-up buttons; a read-only result is not', async () => {
    const t = await setup({
      route: async (r) => ({ outcome: 'capability', name: r.text === 'serum' ? 'search' : 'problem', confidence: 0.9 }),
      call: async (name) =>
        name === 'problem'
          ? { resultType: 'complete', structuredContent: { received: true }, actions: [{ name: 'search', title: 'Shop' }] }
          : complete(),
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow).toBeNull();
    expect(t.s().messages.at(-1)).toMatchObject({
      actor: 'bot',
      capability: 'problem',
      text: 'Received',
      followUp: true,
      actions: [{ name: 'search', title: 'Shop' }],
    });
    await t.s().send('serum');
    expect(t.s().messages.at(-1)).toMatchObject({ capability: 'search' });
    expect(t.s().messages.at(-1)?.followUp).toBeUndefined();
  });

  it('while a call runs, every action is refused (the store side of the locked window)', async () => {
    const gate = deferred<CapabilityResult>();
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: (name) => (name === 'problem' ? gate.promise : Promise.resolve(complete({ rated: true }))),
    });
    await toSummary(t);
    const sending = t.s().choose({ kind: 'submit' });
    expect(t.s().busy).toBe(true);
    const before = { flow: t.s().flow, messages: t.s().messages.length, contextId: t.s().contextId };
    await t.s().send('more');
    await t.s().choose({ kind: 'action', action: { name: 'search' } });
    await t.s().choose({ kind: 'submit' });
    await t.s().edit('text');
    await t.s().edit('text', 'other');
    t.s().cancel();
    await t.s().restart();
    await t.s().rate(t.s().messages[0]!.id, 'up');
    await t.s().ratePast(1, 'up');
    expect(t.s().flow).toBe(before.flow);
    expect(t.s().messages).toHaveLength(before.messages);
    expect(t.s().contextId).toBe(before.contextId);
    expect(t.calls.map((c) => c.name)).toEqual(['problem']);
    gate.resolve(complete({ received: true }));
    await sending;
    expect(t.s().busy).toBe(false);
  });

  it('a step answered locally (typed, pressed, skipped, edited in place) is never busy', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('my parcel is damaged');
    const seen: boolean[] = [];
    const stop = t.store.subscribe((s) => seen.push(s.busy));
    await t.s().choose({ kind: 'option', value: 'damaged' });
    await t.s().send('a@b.co');
    await t.s().edit('email', 'c@d.co');
    stop();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.includes(true)).toBe(false);
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { email: 'c@d.co' } });
  });

  it('a summary answer edited in place: checked like a typed one, no new message, a new key; refused, its step reopens', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused('internal'); },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    const messages = t.s().messages.length;
    await t.s().edit('text', '  two items missing  ');
    expect(t.s().flow).toMatchObject({ at: 'summary', key: null, arguments: { text: 'two items missing' } });
    expect(t.s().messages).toHaveLength(messages);
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[1]?.key).not.toBe(t.calls[0]?.key);
    await t.s().edit('email', 'not an address');
    expect(t.s().flow).toMatchObject({ at: 2, arguments: { email: 'a@b.co' } });
    expect(t.s().flow?.steps[2]?.invalid).toBe('format');
  });

  it("typed text is cut to the open text step's own maxLength (a report's 4,000), else to the list's textMax", async () => {
    const report: CapabilityCard = {
      ...bug,
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 4000 }, page: { type: 'string' } },
        required: ['text', 'page'],
      },
    };
    const t = await setup({
      list: async (r) => listOf(r.contextId ?? 'ctx-1', { capabilities: [report, contact] }),
      route: async () => ({ outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true }),
    });
    await t.s().open();
    await t.s().send('x'.repeat(500));
    expect(t.s().messages.at(-2)?.text).toHaveLength(300);
    await t.s().choose({ kind: 'action', action: { name: 'bug' } });
    await t.s().send('y'.repeat(5000));
    expect(t.s().flow?.arguments.text).toHaveLength(4000);
    await t.s().edit('text', 'z'.repeat(5000));
    expect(t.s().flow?.arguments.text).toHaveLength(4000);
  });

  it('server issues reopen the step at their path', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => ({ resultType: 'complete', isError: true, issues: [{ path: 'email', message: 'Unknown address' }] }),
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow).toMatchObject({ at: 2, key: null, invalid: 1 });
    expect(t.s().flow?.steps[2]?.invalid).toBe('Unknown address');
    await t.s().send('c@d.co');
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { email: 'c@d.co' } });
    expect(t.s().flow?.steps[2]?.invalid).toBeUndefined();
  });

  it('input_required: requested fields become steps, answers merge, the same call is sent again', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async (_name, body) =>
        'orderId' in body.arguments
          ? complete({ received: true })
          : {
              resultType: 'input_required',
              inputRequests: {
                order: {
                  method: 'elicitation/create',
                  params: {
                    mode: 'form',
                    message: 'Which order?',
                    requestedSchema: {
                      type: 'object',
                      properties: { orderId: { type: 'string', oneOf: [{ const: 'o1', title: 'Order 1' }, { const: 'o2', title: 'Order 2' }] } },
                      required: ['orderId'],
                    },
                  },
                },
              },
            },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', text: 'Which order?' });
    expect(t.s().flow).toMatchObject({ source: 'input_required', at: 3, key: null });
    expect(t.s().flow?.steps[3]).toMatchObject({ field: 'orderId', kind: 'enum' });
    await t.s().choose({ kind: 'option', value: 'o2' });
    expect(t.s().flow?.at).toBe('summary');
    await t.s().choose({ kind: 'submit' });
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]?.body.arguments).toEqual({ ...t.calls[0]?.body.arguments, orderId: 'o2' });
    expect(t.calls[1]?.key).not.toBe(t.calls[0]?.key);
    expect(t.s().flow).toBeNull();
  });

  it('a read-only input_required is answered and re-sent without a summary', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      call: async (_name, body) =>
        'brand' in body.arguments
          ? complete()
          : {
              resultType: 'input_required',
              inputRequests: {
                b: {
                  method: 'elicitation/create',
                  params: { mode: 'form', message: 'Which brand?', requestedSchema: { type: 'object', properties: { brand: { type: 'string', enum: ['abib', 'anua'] } }, required: ['brand'] } },
                },
              },
            },
    });
    await t.s().open();
    await t.s().send('serum');
    await t.s().choose({ kind: 'option', value: 'anua' });
    expect(t.calls.map((c) => c.body.arguments)).toEqual([{ query: 'serum' }, { query: 'serum', brand: 'anua' }]);
    expect(t.calls.every((c) => c.key === undefined)).toBe(true);
  });

  it('a task result tells the visitor it is waiting', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => ({ resultType: 'task', task: { taskId: 't1', ttlMs: 1000, status: 'working' } }),
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ capability: 'problem', task: { taskId: 't1', status: 'working' } });
    expect(t.s().flow).toBeNull();
  });
});

describe('built-ins as the store sees them', () => {
  // the cards list() sends for W3's problem, bug and rate (inputs, fills, annotations)
  const problemCard: CapabilityCard = {
    name: 'problem',
    title: 'Report a problem',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', maxLength: 4000 },
        purchase: { type: 'string' },
        orderNumber: { type: 'string', format: 'orderNumber' },
        email: { type: 'string', format: 'email' },
      },
      required: ['text'],
    },
    annotations: WRITE,
    fill: { text: 'message' },
  };
  const bugCard: CapabilityCard = {
    name: 'bug',
    title: 'Report a bug',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' }, page: { type: 'string' }, appVersion: { type: 'string' } },
      required: ['text', 'page'],
    },
    annotations: WRITE,
    fill: { text: 'message', page: 'page', appVersion: 'appVersion' },
  };
  const rateCard: CapabilityCard = {
    name: 'rate',
    title: 'Rate',
    inputSchema: {
      type: 'object',
      properties: { seq: { type: 'integer', minimum: 1 }, value: { type: 'string', enum: ['up', 'down'] } },
      required: ['seq'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    fill: {},
  };
  const builtins = (r: ListRequest) =>
    Promise.resolve(listOf(r.contextId ?? 'ctx-1', { capabilities: [problemCard, bugCard, rateCard, search, contact] }));
  const asks = (request: string, properties: Record<string, unknown>, required: string[]): CapabilityResult => ({
    resultType: 'input_required',
    inputRequests: {
      [request]: {
        method: 'elicitation/create',
        params: { mode: 'form', message: `Your ${request}?`, requestedSchema: { type: 'object', properties, required } },
      },
    },
  });

  it('problem (signed in): the routed text fills the report, straight to the summary; the purchase is the server\'s question', async () => {
    const t = await setup({
      list: builtins,
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async (_n, body) =>
        'purchase' in body.arguments
          ? { ...complete({ received: true }), _meta: { seq: 3 } }
          : asks('purchase', { purchase: { type: 'string', oneOf: [{ const: 'o1', title: 'Order 1' }] } }, ['purchase']),
    });
    await t.s().open();
    await t.s().send('my parcel arrived damaged');
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { text: 'my parcel arrived damaged' } });
    expect(t.s().flow?.steps.map((s) => s.field)).toEqual(['text']); // no purchase, order number or e-mail asked
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow?.steps[t.s().flow?.at as number]).toMatchObject({ field: 'purchase', kind: 'enum', required: true });
    await t.s().choose({ kind: 'option', value: 'o1' });
    expect(t.s().flow?.at).toBe('summary');
    await t.s().choose({ kind: 'submit' });
    expect(t.calls.map((c) => c.body.arguments)).toEqual([
      { text: 'my parcel arrived damaged' },
      { text: 'my parcel arrived damaged', purchase: 'o1' },
    ]);
    expect(t.s().flow).toBeNull();
  });

  describe('asked as one form (problem with the caller\'s choices in its card)', () => {
    const claim: CapabilityCard = {
      ...problemCard,
      form: true,
      inputSchema: {
        type: 'object',
        properties: {
          purchase: { type: 'string', oneOf: [{ const: 'o1', title: 'KB-1' }, { const: 'o2', title: 'KB-2' }] },
          reason: { type: 'string', enum: ['missing', 'delivery', 'other'] },
          items: {
            type: 'array',
            'x-when': { reason: ['missing'] },
            items: { anyOf: [{ const: 'a', title: 'A', 'x-when': { purchase: ['o1'] } }, { const: 'a2', title: 'A2', 'x-when': { purchase: ['o1'] } }, { const: 'b', title: 'B', 'x-when': { purchase: ['o2'] } }] },
          },
          text: { type: 'string', maxLength: 4000, 'x-required-when': { reason: ['other'] } },
        },
        required: ['purchase', 'reason', 'items'],
      },
    };
    const claimSetup = (call: () => Promise<CapabilityResult> = async () => complete({ received: true })) =>
      setup({
        list: (r) => Promise.resolve(listOf(r.contextId ?? 'ctx-1', { capabilities: [claim, search, contact] })),
        route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
        call,
      });
    type Setup = Awaited<ReturnType<typeof claimSetup>>;
    const fill = (t: Setup, field: string, value: unknown) => t.s().choose({ kind: 'fill', field, value });
    const refusedFields = (t: Setup) =>
      Object.fromEntries((t.s().flow?.steps ?? []).filter((s) => s.invalid !== undefined).map((s) => [s.field, s.invalid]));

    it('typed: the message is in the form; nothing is a step, one [Envoyer] sends what fits', async () => {
      const t = await claimSetup();
      await t.s().open();
      await t.s().send('a bottle is missing');
      expect(t.s().flow).toMatchObject({ at: 'form', arguments: { text: 'a bottle is missing' } });
      await fill(t, 'purchase', 'o1');
      await fill(t, 'reason', 'missing');
      await fill(t, 'items', ['a']);
      // another order: the item is not one of its own; its only item is the answer
      await fill(t, 'purchase', 'o2');
      await t.s().choose({ kind: 'submit' });
      expect(t.calls.map((c) => c.body.arguments)).toEqual([{ purchase: 'o2', reason: 'missing', items: ['b'], text: 'a bottle is missing' }]);
      expect(t.s().flow).toBeNull();
    });

    it("an order's button: its order is filled; a late parcel is one pick, then [Envoyer]", async () => {
      const t = await claimSetup();
      await t.s().open();
      await t.s().choose({ kind: 'action', action: { name: 'problem', arguments: { purchase: 'o2' } } });
      expect(t.s().flow?.at).toBe('form');
      await fill(t, 'reason', 'delivery');
      await t.s().choose({ kind: 'submit' });
      expect(t.calls.map((c) => c.body.arguments)).toEqual([{ purchase: 'o2', reason: 'delivery' }]);
    });

    it('[Envoyer] too early: each missing answer says so, nothing sent; answering clears it', async () => {
      const t = await claimSetup();
      await t.s().open();
      await t.s().choose({ kind: 'action', action: { name: 'problem' } });
      await t.s().choose({ kind: 'submit' });
      expect(refusedFields(t)).toEqual({ purchase: 'required', reason: 'required' });
      await fill(t, 'purchase', 'o1');
      await fill(t, 'reason', 'other');
      expect(refusedFields(t)).toEqual({});
      await t.s().choose({ kind: 'submit' });
      expect(refusedFields(t)).toEqual({ text: 'required' });
      expect(t.calls).toHaveLength(0);
    });

    it("the server's refusal shows on its question, the answers kept; the next [Envoyer] has a new key once one changed", async () => {
      let refuse = true;
      const t = await claimSetup(async () =>
        refuse
          ? { resultType: 'complete', isError: true, issues: [{ path: 'purchase', message: 'Not yours' }] }
          : complete({ received: true })
      );
      await t.s().open();
      await t.s().choose({ kind: 'action', action: { name: 'problem', arguments: { purchase: 'o1' } } });
      await fill(t, 'reason', 'delivery');
      await t.s().choose({ kind: 'submit' });
      expect(t.s().flow).toMatchObject({ at: 'form', arguments: { purchase: 'o1', reason: 'delivery' } });
      expect(refusedFields(t)).toEqual({ purchase: 'Not yours' });
      refuse = false;
      await fill(t, 'text', 'late');
      await t.s().choose({ kind: 'submit' });
      expect(t.calls).toHaveLength(2);
      expect(t.calls[1]!.key).not.toBe(t.calls[0]!.key);
      expect(t.s().flow).toBeNull();
    });

    it('[Annuler] leaves it, nothing sent', async () => {
      const t = await claimSetup();
      await t.s().open();
      await t.s().choose({ kind: 'action', action: { name: 'problem' } });
      t.s().cancel();
      expect(t.s().flow).toBeNull();
      expect(t.calls).toHaveLength(0);
    });
  });

  it('problem (guest): order number and e-mail are asked only when the server asks for them', async () => {
    const t = await setup({
      list: builtins,
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async (_n, body) =>
        'email' in body.arguments
          ? complete({ received: true })
          : asks('guest', { orderNumber: { type: 'string', format: 'orderNumber' }, email: { type: 'string', format: 'email' } }, ['orderNumber', 'email']),
    });
    await t.s().open();
    await t.s().send('an item is missing');
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ text: 'Your guest?' });
    await t.s().send('KB-1234');
    await t.s().send('a@b.co');
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { text: 'an item is missing', orderNumber: 'KB-1234', email: 'a@b.co' } });
  });

  it('an optional field the server asks for gets [Passer]', async () => {
    // eslint-disable-next-line prefer-const -- why: the fake reads the fixture it belongs to
    let t: Awaited<ReturnType<typeof setup>>;
    t = await setup({
      list: builtins,
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      // asks once; the second call (answered or skipped) completes
      call: async () => (t.calls.length > 1 ? complete({ received: true }) : asks('purchase', { purchase: { type: 'string' } }, [])),
    });
    await t.s().open();
    await t.s().send('skipped');
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow?.steps[t.s().flow?.at as number]).toMatchObject({ field: 'purchase', required: false });
    await t.s().choose({ kind: 'skip' });
    expect(t.s().flow).toMatchObject({ at: 'summary' });
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[1]?.body.arguments).toEqual({ text: 'skipped' });
  });

  it('bug: page and app version filled by the host, only the text is asked; no app version, not asked', async () => {
    const t = await setup({ list: builtins });
    await t.s().open();
    await t.s().choose({ kind: 'action', action: { name: 'bug' } });
    expect(t.s().flow?.steps.map((s) => s.field)).toEqual(['text', 'page', 'appVersion']);
    expect(t.s().flow).toMatchObject({ at: 0, arguments: { page: '/cart', appVersion: '1.2.3' } });
    await t.s().send('the button does nothing');
    expect(t.s().flow?.at).toBe('summary');
    t.s().cancel();
    t.s().configure({ ...t.s().deps!, context: () => ({ page: '/home' }) });
    await t.s().choose({ kind: 'action', action: { name: 'bug' } });
    await t.s().send('blank page');
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { text: 'blank page', page: '/home' } });
  });

  it('bug from typed text: the message is the report, straight to the summary; its pencil edits it in place', async () => {
    const t = await setup({ list: builtins, route: async () => ({ outcome: 'capability', name: 'bug', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('the chat shows one reply in two bubbles');
    expect(t.routes).toHaveLength(1);
    expect(t.s().flow).toMatchObject({
      capability: 'bug',
      at: 'summary',
      arguments: { text: 'the chat shows one reply in two bubbles', page: '/cart', appVersion: '1.2.3' },
    });
    await t.s().edit('text', 'one reply shows as two bubbles');
    expect(t.s().flow).toMatchObject({ at: 'summary', arguments: { text: 'one reply shows as two bubbles' } });
    expect(t.calls).toEqual([]);
  });

  it('rate: the value comes from the press, never asked; a withdrawal sends no value', async () => {
    const t = await setup({
      list: builtins,
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      call: async (name) => (name === 'rate' ? complete({ rated: true }) : { ...complete(), _meta: { seq: 2 } }),
    });
    await t.s().open();
    await t.s().send('serum');
    const answer = t.s().messages.at(-1)!;
    await t.s().rate(answer.id, 'down');
    expect(t.s().flow).toBeNull();
    await t.s().rate(answer.id, null);
    expect(t.calls.filter((c) => c.name === 'rate').map((c) => c.body.arguments)).toEqual([
      { seq: 2, value: 'down' },
      { seq: 2 },
    ]);
    expect(t.s().ratings).toEqual({});
  });
});

describe('view (what the visitor sees, owner rule 2026-12-10)', () => {
  it('the welcome shows whole, its buttons titled from the list; before it, loading and nothing else', async () => {
    const t = await setup();
    expect(t.s().view).toEqual({ messages: [], loading: true, canType: false });
    await t.s().open();
    expect(t.s().view.loading).toBe(false);
    expect(t.s().view.messages).toMatchObject([
      { actor: 'bot', text: 'Hello', actions: [{ name: 'problem', title: 'Report a problem' }] },
    ]);
  });

  it('a new bot message waits for its typing time behind loading, then shows whole', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const t = await setup();
      await t.s().open();
      // nothing on screen yet: typing follows the list from the first frame
      expect(t.s().view).toEqual({ messages: [], loading: true, canType: true });
      const welcome = t.s().messages[0];
      if (!welcome) throw new Error('no welcome');
      await vi.advanceTimersByTimeAsync(getPaceDelay(welcome) - 1);
      expect(t.s().view).toEqual({ messages: [], loading: true, canType: true });
      await vi.advanceTimersByTimeAsync(1);
      expect(t.s().view.loading).toBe(false);
      expect(t.s().view.messages).toMatchObject([{ text: 'Hello', actions: [{ title: 'Report a problem' }] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a step shows only whole: the question, its titled options and [Annuler]; loading before', async () => {
    const gate = deferred<RouteResult>();
    const t = await setup({ route: () => gate.promise });
    await t.s().open();
    const sending = t.s().send('my parcel is damaged');
    await settled();
    expect(t.s().view.loading).toBe(true);
    expect(t.s().view.messages.at(-1)).toMatchObject({ actor: 'user', text: 'my parcel is damaged' });
    expect(t.s().view.messages.some((m) => m.live)).toBe(false);
    gate.resolve({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    await sending;
    expect(t.s().view.loading).toBe(false);
    expect(t.s().view.messages.at(-1)).toMatchObject({
      actor: 'bot',
      text: 'Kind',
      live: {
        step: { field: 'kind', options: [{ value: 'damaged', title: 'Damaged' }, { value: 'missing', title: 'Missing' }] },
        cancel: true,
      },
    });
  });

  it('the summary shows whole with [Envoyer]; it stays, locked, while its send runs, then the result shows', async () => {
    const gate = deferred<CapabilityResult>();
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: () => gate.promise,
    });
    await toSummary(t);
    expect(t.s().view.loading).toBe(false);
    const summary = t.s().view.messages.at(-1);
    expect(summary).toMatchObject({
      actor: 'bot',
      live: {
        cancel: true,
        summary: [
          { field: 'text', value: 'my parcel is damaged' },
          { field: 'kind', value: 'Damaged' },
          { field: 'email', value: 'a@b.co' },
        ],
      },
    });
    const sending = t.s().choose({ kind: 'submit' });
    await settled();
    expect(t.s().view.loading).toBe(true);
    expect(t.s().view.messages.at(-1)).toBe(summary);
    gate.resolve(complete());
    await sending;
    expect(t.s().view.loading).toBe(false);
    expect(t.s().view.messages.some((m) => m.live?.summary)).toBe(false);
    expect(t.s().view.messages.at(-1)).toMatchObject({ actor: 'bot', followUp: true });
  });

  it('a press never shows a half turn: nothing new but loading until the answer is whole', async () => {
    const gate = deferred<CapabilityResult>();
    const t = await setup({ call: () => gate.promise });
    await t.s().open();
    const before = t.s().view.messages;
    const pressing = t.s().choose({ kind: 'action', action: { name: 'search', arguments: { query: 'serum' } } });
    await settled();
    expect(t.s().view.loading).toBe(true);
    expect(t.s().view.messages.slice(0, before.length)).toEqual(before);
    expect(t.s().view.messages.slice(before.length).every((m) => m.actor === 'user' && !m.live)).toBe(true);
    gate.resolve(complete());
    await pressing;
    expect(t.s().view.loading).toBe(false);
    expect(t.s().view.messages.at(-1)).toMatchObject({ actor: 'bot', content: { text: 'done' } });
  });
});

describe('misses', () => {
  it('invalid answers counted with router misses: from the limit on, the bot offers contact', async () => {
    const t = await setup({
      route: async (r) =>
        r.text === 'report'
          ? { outcome: 'capability', name: 'problem', confidence: 0.9 }
          : { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true },
    });
    await t.s().open();
    await t.s().send('blah'); // a router miss
    await t.s().send('report');
    await t.s().send('nope'); // the kind step: not an option
    expect(t.s().misses).toBe(2);
    expect(t.s().flow?.invalid).toBe(1);
    expect(t.s().messages.some((m) => m.error === 'invalid-limit')).toBe(false);
    await t.s().send('nope again');
    expect(t.s().misses).toBe(3);
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', error: 'invalid-limit', actions: [{ name: 'contact' }] });
    expect(t.s().flow).toMatchObject({ capability: 'problem', at: 1 }); // the step stays open
  });

  it("router misses alone reach the limit too: the contact offer joins the router's reply (one reply, one message), when the list holds it", async () => {
    const t = await setup();
    await t.s().open();
    for (const text of ['a', 'b']) await t.s().send(text);
    expect(t.s().messages.at(-1)).toMatchObject({ text: 'Sorry?', actions: [] });
    await t.s().send('c');
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', text: 'Sorry?', actions: [{ name: 'contact' }] });
    expect(t.s().messages.some((m) => m.error === 'invalid-limit')).toBe(false);
    const without = await setup({ list: async (r) => listOf(r.contextId ?? 'ctx-1', { capabilities: [search] }) });
    await without.s().restart();
    for (const text of ['a', 'b', 'c']) await without.s().send(text);
    expect(without.s().messages.at(-1)).toMatchObject({ text: 'Sorry?', actions: [] });
  });
});

describe('conversation', () => {
  it('gets every message with capped history until [Annuler]', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'answer', confidence: 0.9 }),
      call: async (_n, body) => complete({ text: `re: ${String(body.arguments.question)}` }),
    });
    await t.s().open();
    await t.s().send('what is niacinamide');
    await t.s().send('and retinol?');
    await t.s().send('together?');
    expect(t.routes).toHaveLength(1);
    expect(t.calls.map((c) => c.body.arguments.question)).toEqual(['what is niacinamide', 'and retinol?', 'together?']);
    expect(t.s().conversation).toEqual({ name: 'answer' });
    const last = t.calls[2]?.body.history;
    expect(last).toHaveLength(3); // historyItemsMax
    expect(last?.every((h) => h.text.length <= 10)).toBe(true); // historyTextMax
    expect(last?.at(-1)).toEqual({ role: 'assistant', text: 're: and re' });
    t.s().cancel();
    await t.s().send('hello');
    expect(t.routes).toHaveLength(2);
    expect(t.s().conversation).toEqual({ name: 'answer' });
  });

  it('a routed capability starts with the arguments the router set (an entity verb\'s table), every message after it too', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'answer', arguments: { table: 'products' }, confidence: 0.9 }),
      call: async (_n, body) => complete({ text: `re: ${String(body.arguments.question)}` }),
    });
    await t.s().open();
    await t.s().send('a cream for dry skin');
    await t.s().send('no perfume');
    expect(t.routes).toHaveLength(1);
    expect(t.calls.map((c) => c.body.arguments)).toEqual([
      { table: 'products', question: 'a cream for dry skin' },
      { table: 'products', question: 'no perfume' },
    ]);
    expect(t.s().conversation).toEqual({ name: 'answer', arguments: { table: 'products' } });
  });

  it('cards, a group or links are the answer\'s own buttons: [Annuler] alone under them; under text, nothing', async () => {
    const answers = [
      { text: 'Here', cards: { kind: 'product', items: [{ id: 'p1' }] } },
      { text: 'Here', group: { id: 'b1', label: 'Brand', card: {} } },
      { text: 'Here', links: [{ title: 'Guide', url: '/guide' }] },
      { text: 'Just words' },
    ];
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'answer', confidence: 0.9 }),
      call: async () => complete(answers.shift()),
    });
    await t.s().open();
    for (const question of ['cards', 'group', 'links']) {
      await t.s().send(question);
      await settled();
      expect(t.s().view.messages.at(-1)?.live).toEqual({ cancel: true });
    }
    await t.s().send('words');
    await settled();
    expect(t.s().view.messages.at(-1)?.live).toEqual({ cancel: true });
  });

  it("a router offtopic reply shows its own buttons (the scope the server sent), under the reply only", async () => {
    const t = await setup({
      route: async () => ({
        outcome: 'offtopic',
        text: 'Sorry?',
        actions: [{ name: 'problem', title: 'Report a problem' }, { name: 'contact', title: 'Contact us' }],
        typing: true,
      }),
    });
    await t.s().open();
    await t.s().send('blah');
    await settled();
    const reply = t.s().view.messages.at(-1);
    expect(reply).toMatchObject({
      actor: 'bot',
      text: 'Sorry?',
      actions: [{ name: 'problem' }, { name: 'contact' }],
    });
    expect(reply?.live).toBeUndefined();
  });

  it('a non-conversation capability sends no history', async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }) });
    await t.s().open();
    await t.s().send('serum');
    expect(t.calls[0]?.body).not.toHaveProperty('history');
  });
});

describe('caps', () => {
  it('never sends more than the list publishes: typed text, history items and their length', async () => {
    const t = await setup({
      list: async (r) => listOf(r.contextId ?? 'ctx-1', { settings: { invalidAnswerLimit: 9, textMax: 5, historyItemsMax: 2, historyTextMax: 4 } }),
      route: async () => ({ outcome: 'capability', name: 'answer', confidence: 0.9 }),
      call: async () => complete({ text: 'a long answer' }),
    });
    await t.s().open();
    await t.s().send('a very long question');
    await t.s().send('another long one');
    expect(t.routes[0]?.text).toBe('a ver');
    expect(t.calls.map((c) => c.body.arguments.question)).toEqual(['a ver', 'anoth']);
    const history = t.calls[1]?.body.history ?? [];
    expect(history.length).toBeLessThanOrEqual(2);
    expect(history.every((h) => h.text.length <= 4)).toBe(true);
  });
});

describe('server refusals', () => {
  it('403: forbidden message, the write stays on its summary, list refetched', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused('permission-denied'); },
    });
    await toSummary(t);
    const before = t.lists.length;
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'forbidden', capability: 'problem' });
    expect(t.s().flow).toMatchObject({ at: 'summary', key: t.calls[0]?.key });
    expect(t.lists.length).toBe(before + 1);
  });

  it('409: in-progress message, summary kept, the next press reuses the key', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused('idempotency-in-progress'); },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'in-progress' });
    expect(t.s().flow).toMatchObject({ at: 'summary', key: t.calls[0]?.key });
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[1]?.key).toBe(t.calls[0]?.key);
  });

  it('any other server code is a server message; a write keeps its summary', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused('internal'); },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'server' });
    expect(t.s().flow).toMatchObject({ at: 'summary', key: t.calls[0]?.key });
  });

  it('a read the server failed: contact and a retry, which sends the same call again in place of the error', async () => {
    let down = true;
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      call: async () => {
        if (down) throw refused('internal');
        return complete();
      },
    });
    await t.s().open();
    await t.s().send('serum');
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'server', actions: [{ name: 'contact' }] });
    expect(t.s().failed?.messageId).toBe(t.s().messages.at(-1)?.id);
    down = false;
    await t.s().choose({ kind: 'retry' });
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]?.body).toEqual(t.calls[0]?.body);
    expect(t.routes).toHaveLength(1);
    expect(t.s().messages.some((m) => m.error)).toBe(false);
    expect(t.s().failed).toBeNull();
  });

  it('a read no server answered: a retry, without contact, which sends the same call again', async () => {
    let down = true;
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      call: async () => {
        if (down) throw refused();
        return complete();
      },
    });
    await t.s().open();
    await t.s().send('serum');
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'network' });
    expect(t.s().messages.at(-1)?.actions ?? []).toEqual([]);
    expect(t.s().failed?.messageId).toBe(t.s().messages.at(-1)?.id);
    down = false;
    await t.s().choose({ kind: 'retry' });
    expect(t.calls[1]?.body).toEqual(t.calls[0]?.body);
    expect(t.s().messages.some((m) => m.error)).toBe(false);
    expect(t.s().failed).toBeNull();
  });

  it('a typed message the server failed to route: the retry routes it again, with one visitor bubble', async () => {
    let down = true;
    const t = await setup({
      route: async () => {
        if (down) throw refused('internal');
        return { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true };
      },
    });
    await t.s().open();
    await t.s().send('hello');
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'server' });
    down = false;
    await t.s().choose({ kind: 'retry' });
    expect(t.routes.map((r) => r.text)).toEqual(['hello', 'hello']);
    expect(t.s().messages.filter((m) => m.actor === 'user')).toHaveLength(1);
    expect(t.s().messages.at(-1)).toMatchObject({ text: 'Sorry?' });
  });

  it('422: key-reused message, summary kept, key dropped', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused('idempotency-key-reused'); },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'key-reused' });
    expect(t.s().flow).toMatchObject({ at: 'summary', key: null });
  });

  it('a capability the last list does not hold is refused without a call', async () => {
    const t = await setup();
    await t.s().open();
    await t.s().choose({ kind: 'action', action: { name: 'approve', title: 'Approve' } });
    expect(t.calls).toEqual([]);
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'forbidden' });
  });

  it('a transport that throws something else is a bug: it propagates, busy is released', async () => {
    const t = await setup({ route: async () => { throw new TypeError('boom'); } });
    await t.s().open();
    await expect(t.s().send('hi')).rejects.toThrow('boom');
    expect(t.s().busy).toBe(false);
  });
});

describe('user change', () => {
  it('busy while the list is refetched; the server keeps the context (adoption)', async () => {
    const gate = deferred<ListResult>();
    let hold = false;
    const u = await setup({ list: async (r) => (hold ? gate.promise : listOf(r.contextId ?? 'ctx-1')) });
    await u.s().open();
    await u.s().send('blah');
    hold = true;
    const changing = u.s().setUser('u1');
    expect(u.s()).toMatchObject({ busy: true, reloading: true });
    await u.s().send('ignored while busy');
    gate.resolve(listOf('ctx-1'));
    await changing;
    expect(u.s()).toMatchObject({ busy: false, reloading: false, userId: 'u1', contextId: 'ctx-1' });
    // a sign-in presents the guest's context and asks for the conversation to continue
    expect(u.lists.at(-1)).toEqual({ contextId: 'ctx-1', language: 'fr', resume: true });
    expect(u.s().messages.map((m) => m.text)).toEqual(['Hello', 'blah', 'Sorry?']);
  });

  it('a list that fails after a user change leaves the store in error', async () => {
    let down = false;
    const t = await setup({
      list: async (r) => {
        if (down) throw refused();
        return listOf(r.contextId ?? 'ctx-1');
      },
    });
    await t.s().open();
    down = true;
    await t.s().setUser('u1');
    expect(t.s()).toMatchObject({ status: 'error', reloading: false, busy: false });
  });

  it('the server decides the context; the same user again is no change', async () => {
    let ctx = 'ctx-1';
    const t = await setup({ list: async () => listOf(ctx) });
    await t.s().open();
    ctx = 'ctx-2';
    await t.s().setUser('u1');
    expect(t.s().contextId).toBe('ctx-2');
    await t.s().setUser('u1');
    expect(t.lists).toHaveLength(2);
  });

  it("one account's window state never shows to the next: sign-out, then another account", async () => {
    const t = await setup({
      call: async (name) => (name === 'history' ? complete({ conversations: [past('a')] }) : complete()),
    });
    await t.s().setUser('u1');
    await t.s().open();
    await t.s().openHistory();
    const welcome = t.s().messages[0]!;
    t.s().see(welcome.id);
    t.s().reopen(welcome.id);
    t.s().setDictation('listening', { fr: 'available' });
    expect(t.s().historyView).not.toBeNull();
    await t.s().setUser(null);
    await t.s().setUser('u2');
    expect(t.s()).toMatchObject({ historyView: null, seen: null, reopened: [], userId: 'u2' });
    expect(t.s().dictation).toEqual({ status: 'idle', support: { fr: 'available' } });
  });

  it("a History read answered for the previous account after the switch is ignored", async () => {
    const gate = deferred<CapabilityResult>();
    const t = await setup({
      call: (name) => (name === 'history' ? gate.promise : Promise.resolve(complete())),
    });
    await t.s().setUser('u1');
    await t.s().open();
    const reading = t.s().openHistory();
    await t.s().setUser(null);
    gate.resolve(complete({ conversations: [past('a')] }));
    await reading;
    expect(t.s().historyView).toBeNull();
  });

  it('restart asks for a new context', async () => {
    const t = await setup({ list: async (r) => listOf(r.contextId ?? `ctx-${Math.random()}`) });
    await t.s().open();
    const first = t.s().contextId;
    await t.s().send('blah');
    await t.s().restart();
    expect(t.lists.at(-1)?.contextId).toBeNull();
    expect(t.s().contextId).not.toBe(first);
    expect(t.s().messages).toHaveLength(1);
  });
});

describe('ratings', () => {
  it('bot messages carry the server turn number of their result (_meta.seq)', async () => {
    const t = await setup({
      route: async (r) =>
        r.text === 'serum'
          ? { outcome: 'capability', name: 'search', confidence: 0.9, _meta: { seq: 4 } }
          : { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true, _meta: { seq: 6 } },
      call: async () => ({ ...complete(), _meta: { seq: 5 } }),
    });
    await t.s().open();
    await t.s().send('serum');
    expect(t.s().messages.at(-1)).toMatchObject({ capability: 'search', seq: 5 });
    await t.s().send('blah');
    expect(t.s().messages.at(-1)).toMatchObject({ text: 'Sorry?', seq: 6 });
    expect(t.s().messages[0]?.seq).toBeUndefined(); // the welcome is no turn
  });

  it("a browser capability reached by typed text is the router's answer: its button carries the route's seq", async () => {
    const t = await setup({ route: async () => ({ outcome: 'capability', name: 'openCart', confidence: 0.9, _meta: { seq: 3 } }) });
    await t.s().open();
    await t.s().send('open my cart');
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', actions: [{ name: 'openCart' }], seq: 3 });
  });

  it('a rating is the rate capability with its own key, shown once recorded; no seq, no rating', async () => {
    let fail = false;
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      call: async (name) => {
        if (name === 'rate' && fail) throw refused();
        return name === 'rate' ? complete({ recorded: true }) : { ...complete(), _meta: { seq: 7 } };
      },
    });
    await t.s().open();
    await t.s().rate(t.s().messages[0]!.id, 'up');
    expect(t.calls).toEqual([]); // the welcome has no seq: nothing to rate
    await t.s().send('serum');
    const answer = t.s().messages.at(-1)!;
    await t.s().rate(answer.id, 'up');
    const rates = t.calls.filter((c) => c.name === 'rate');
    expect(rates).toEqual([
      { name: 'rate', body: { contextId: 'ctx-1', language: 'fr', arguments: { seq: 7, value: 'up' } }, key: expect.any(String) },
    ]);
    expect(t.s().ratings).toEqual({ [answer.id]: 'up' });
    fail = true;
    await t.s().rate(answer.id, null);
    expect(t.s().ratings).toEqual({ [answer.id]: 'up' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'network', capability: 'rate' });
    fail = false;
    await t.s().rate(answer.id, null);
    expect(t.s().ratings).toEqual({});
    const keys = t.calls.filter((c) => c.name === 'rate').map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('rating is refused while the bot answers and while a user change reloads; a rating is busy while it runs', async () => {
    const gate = deferred<CapabilityResult>();
    let held = false;
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      call: async (name) =>
        name === 'rate' ? complete({ rated: true }) : held ? gate.promise : { ...complete(), _meta: { seq: 7 } },
    });
    await t.s().open();
    await t.s().send('serum');
    const answer = t.s().messages.at(-1)!;
    held = true;
    const answering = t.s().send('again');
    await vi.waitFor(() => expect(t.calls.filter((c) => c.name === 'search')).toHaveLength(2));
    expect(t.s().busy).toBe(true);
    await t.s().rate(answer.id, 'down');
    expect(t.s().ratings).toEqual({});
    expect(t.calls.filter((c) => c.name === 'rate')).toEqual([]);
    gate.resolve(complete());
    await answering;
    const rating = t.s().rate(answer.id, 'down');
    expect(t.s().busy).toBe(true);
    await rating;
    expect(t.s()).toMatchObject({ busy: false, ratings: { [answer.id]: 'down' } });
    t.store.setState({ reloading: true, busy: true });
    await t.s().rate(answer.id, 'up');
    expect(t.s().ratings).toEqual({ [answer.id]: 'down' });
  });

  it("a past conversation's answer is rated in its own context, shown once recorded; a refusal is the bot's message", async () => {
    let refuse = false;
    const t = await setup({
      call: async (name) =>
        name === 'history'
          ? complete({ conversations: [past('old-ctx', 'down')] })
          : name === 'rate' && refuse
            ? { resultType: 'complete', isError: true, issues: [{ path: 'seq', message: 'Unknown answer' }] }
            : complete({ rated: true }),
    });
    await t.s().open();
    await t.s().openHistory();
    t.s().showPast('old-ctx');
    expect(t.s().historyView).toMatchObject({ at: 'past', contextId: 'old-ctx', ratings: { 'past:3:bot': 'down' } });
    await t.s().ratePast(3, 'up');
    expect(t.calls.at(-1)).toMatchObject({
      name: 'rate',
      body: { contextId: 'ctx-1', arguments: { seq: 3, value: 'up', contextId: 'old-ctx' } },
    });
    expect(t.s().historyView).toMatchObject({ ratings: { 'past:3:bot': 'up' } });
    refuse = true;
    await t.s().ratePast(3, null);
    expect(t.s().historyView).toMatchObject({ ratings: { 'past:3:bot': 'up' } });
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'bot', error: 'server', text: 'Unknown answer', capability: 'rate' });
  });
});

/** One of the visitor's past conversations as the `history` capability returns it: one exchange (turn 3). */
const past = (contextId: string, rating: ChatRating | null = null): ChatPastConversation => ({
  contextId,
  startedAt: '2026-12-01T10:00:00.000Z',
  lastAt: '2026-12-01T10:01:00.000Z',
  messages: [{ at: '2026-12-01T10:00:00.000Z', seq: 3, text: 'Where is my parcel', reply: 'It shipped', rating }],
});

describe('History (in the store: a remounted window shows the same)', () => {
  it('lists the past conversations with something said, the current one left out, the latest five; opens one read-only', async () => {
    const t = await setup({
      call: async (name) =>
        name === 'history'
          ? complete({
              conversations: [past('ctx-1'), { ...past('empty'), messages: [] }, ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => past(id))],
            })
          : complete(),
    });
    await t.s().open();
    const reading = t.s().openHistory();
    expect(t.s().historyView).toEqual({ at: 'list', rows: null, failed: false });
    await reading;
    const listed = t.s().historyView;
    expect(listed?.at === 'list' ? listed.rows?.map((row) => row.contextId) : null).toEqual(['a', 'b', 'c', 'd', 'e']);
    t.s().showPast('b');
    expect(t.s().historyView).toMatchObject({
      at: 'past',
      contextId: 'b',
      messages: [
        { actor: 'user', text: 'Where is my parcel', seq: 3 },
        { id: 'past:3:bot', actor: 'bot', text: 'It shipped', seq: 3 },
      ],
    });
    t.s().closeHistory();
    expect(t.s().historyView).toBeNull();
  });

  it("a read answered after the visitor moved on is dropped; a failed read is the list's notice", async () => {
    const gate = deferred<CapabilityResult>();
    let down = false;
    const t = await setup({
      call: (name) =>
        name !== 'history' ? Promise.resolve(complete()) : down ? Promise.reject(refused('internal')) : gate.promise,
    });
    await t.s().open();
    const reading = t.s().openHistory();
    t.s().closeHistory();
    gate.resolve(complete({ conversations: [past('a')] }));
    await reading;
    expect(t.s().historyView).toBeNull();
    down = true;
    await t.s().openHistory();
    expect(t.s().historyView).toEqual({ at: 'list', rows: [], failed: true });
  });

  it('« New » shows the new conversation: History closes', async () => {
    const t = await setup({ call: async (name) => (name === 'history' ? complete({ conversations: [past('a')] }) : complete()) });
    await t.s().open();
    await t.s().send('blah');
    await t.s().openHistory();
    await t.s().restart();
    expect(t.s().historyView).toBeNull();
  });
});

describe('unavailable (the first list not read, owner 2026-12-15)', () => {
  it('a failing first list: error and nothing loading; a retry shows the dots, error until it answers, then the welcome', async () => {
    let down = true;
    const t = await setup({
      list: async (r) => {
        if (down) throw refused('internal');
        return listOf(r.contextId ?? 'ctx-1');
      },
    });
    await t.s().open();
    await settled();
    expect(t.s()).toMatchObject({ status: 'error', busy: false });
    expect(t.s().view).toEqual({ messages: [], loading: false, canType: false });
    down = false;
    const retrying = t.s().retry();
    await settled();
    expect(t.s()).toMatchObject({ status: 'error', view: { loading: true } });
    await retrying;
    await settled();
    expect(t.s().status).toBe('ready');
    expect(t.s().view.messages).toMatchObject([{ actor: 'bot', text: 'Hello' }]);
  });
});

describe("the window's state (owner 2026-12-15: it survives the panel's remounts)", () => {
  it('typing stays open or closed as shown while loading, then follows the turn shown', async () => {
    const gate = deferred<RouteResult>();
    const t = await setup({ route: () => gate.promise });
    await t.s().open();
    await settled();
    expect(t.s().view.canType).toBe(true);
    const sending = t.s().send('hi');
    await settled();
    t.store.setState({ list: { ...t.s().list!, typing: false } });
    await settled();
    expect(t.s().view).toMatchObject({ loading: true, canType: true });
    gate.resolve({ outcome: 'offtopic', text: 'Sorry?', actions: [], typing: false });
    await sending;
    await settled();
    expect(t.s().view).toMatchObject({ loading: false, canType: false });
  });

  it('opening marks the window opened and takes the teaser away', async () => {
    const t = await setup();
    t.s().showTeaser(true);
    expect(t.s()).toMatchObject({ opened: false, teaserShown: true });
    await t.s().open();
    expect(t.s()).toMatchObject({ opened: true, teaserShown: false });
  });

  it('the last message seen; buttons a pencil brought back, until one of them is pressed', async () => {
    const t = await setup();
    await t.s().open();
    const welcome = t.s().messages[0]!;
    t.s().see(welcome.id);
    expect(t.s().seen).toBe(welcome.id);
    t.s().reopen(welcome.id);
    expect(t.s().reopened).toEqual([welcome.id]);
    await t.s().choose({ kind: 'action', action: { name: 'problem' }, from: { messageId: welcome.id, index: 0 } });
    expect(t.s().reopened).toEqual([]);
  });

  it("dictation: the device's support kept per language, with the microphone's state", async () => {
    const t = await setup();
    t.s().setDictation('checking');
    t.s().setDictation('listening', { fr: 'available' });
    t.s().setDictation('idle', { en: 'unavailable' });
    expect(t.s().dictation).toEqual({ status: 'idle', support: { fr: 'available', en: 'unavailable' } });
  });
});

describe('session cap', () => {
  it("the server's session-cap-reached closes typing as limitReached: from list, a route result or its 429; a new conversation types again", async () => {
    let capped = false;
    let refuse = false;
    const t = await setup({
      list: async (r) =>
        // a new conversation (no context asked) is never capped
        capped && r.contextId !== null
          ? listOf(r.contextId, { typing: false, limit: 'session-cap-reached' })
          : listOf(r.contextId ?? `ctx-${Math.random()}`),
      route: async () => {
        if (refuse) throw new DoNotDevError('limit', 'rate-limit-exceeded', { details: { serverCode: 'session-cap-reached' } });
        return { outcome: 'offtopic', text: 'Off topic', actions: [], typing: false, limit: 'session-cap-reached' };
      },
    });
    await t.s().open();
    expect(t.s().limitReached).toBe(false);
    // the message that reached the cap
    await t.s().send('last');
    expect(t.s()).toMatchObject({ limitReached: true, list: { typing: false } });
    // a reload reads it from list
    capped = true;
    t.store.setState({ limitReached: false });
    await t.s().open();
    expect(t.s().limitReached).toBe(true);
    // a stale window typing past the cap: refused, no failure message
    t.store.setState({ limitReached: false, list: { ...t.s().list!, typing: true } });
    refuse = true;
    const before = t.s().messages.length;
    await t.s().send('past');
    expect(t.s().limitReached).toBe(true);
    expect(t.s().messages.slice(before).some((m) => m.error !== undefined)).toBe(false);
    // « New conversation »
    await t.s().restart();
    expect(t.s().limitReached).toBe(false);
  });
});

describe('delivery (ticks)', () => {
  it("the visitor's messages get the turn number of the route or call that logged them", async () => {
    const gate = deferred<CapabilityResult>();
    const t = await setup({
      route: async (r) =>
        r.text === 'serum'
          ? { outcome: 'capability', name: 'search', confidence: 0.9, _meta: { seq: 4 } }
          : { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true },
      call: async () => gate.promise,
    });
    await t.s().open();
    const sending = t.s().send('serum');
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    // routed: logged as turn 4 before the answer comes
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'user', text: 'serum', seq: 4 });
    gate.resolve({ ...complete(), _meta: { seq: 5 } });
    await sending;
    // a result without a turn number acknowledges nothing
    await t.s().send('blah');
    expect(t.s().messages.find((m) => m.text === 'blah')?.seq).toBeUndefined();
  });

  it("a press keeps the message and button it came from", async () => {
    const t = await setup();
    await t.s().open();
    const welcome = t.s().messages[0]!;
    await t.s().choose({ kind: 'action', action: { name: 'openCart' }, from: { messageId: welcome.id, index: 1 } });
    expect(t.s().messages.at(-1)).toMatchObject({ actor: 'user', pressed: { messageId: welcome.id, index: 1 } });
  });
});

describe('persistence', () => {
  const stored = () => JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as { state: Partial<ChatbotState> };

  it('a guest: hydrates, writes the conversation back (nothing else), applies another tab\'s write', async () => {
    const saved = {
      userId: null,
      contextId: 'ctx-9',
      messages: [{ id: 'm1', actor: 'user', at: '2026-12-09T09:00:00Z', text: 'earlier' }],
      flow: null,
      failed: null,
      conversation: null,
      misses: 1,
      ratings: {},
    };
    window.localStorage.setItem(KEY, JSON.stringify({ state: saved, version: 0 }));
    await reload();
    const t = await setup();
    expect(t.s()).toMatchObject({ userId: null, contextId: 'ctx-9', misses: 1 });
    await t.s().open();
    expect(t.lists[0]).toEqual({ contextId: 'ctx-9', language: 'fr' });
    expect(t.s().messages.map((m) => m.text)).toEqual(['earlier']);
    await t.s().send('blah');
    expect(stored().state.messages?.map((m) => m.text)).toEqual(['earlier', 'blah', 'Sorry?']);
    expect(Object.keys(stored().state).sort()).toEqual(Object.keys(saved).sort());
    window.localStorage.setItem(KEY, JSON.stringify({ state: { ...saved, messages: [], misses: 0 }, version: 0 }));
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    await vi.waitFor(() => expect(t.s().messages).toEqual([]));
    expect(t.s().deps).not.toBeNull(); // the host's services survive another tab's write
    // the same visitor after a reload: nothing to refetch
    await t.s().setUser(null);
    expect(t.lists).toHaveLength(1);
  });

  // REGRESSION: a guest's question whose page closed before the answer stayed without an answer,
  // a button or a retry
  it.each(['call', 'route'] as const)('a page closed before the answer (%s): the question offers its retry', async (at) => {
    const search = { outcome: 'capability', name: 'search', confidence: 0.9 } as const;
    let leave = () => {};
    const closed = new Promise<never>((_, reject) => {
      leave = () => reject(refused());
    });
    const t = await setup({
      route: async () => (at === 'route' ? closed : search),
      call: async () => closed,
      realUuid: true,
    });
    await t.s().open();
    const sending = t.s().send('serum');
    await vi.waitFor(() => expect(at === 'route' ? t.routes : t.calls).toHaveLength(1));
    // what the closed page left in storage; its request then ends, since `reload` keeps this
    // store's busy count where a real page starts a new one
    const left = window.localStorage.getItem(KEY)!;
    leave();
    await sending;
    window.localStorage.setItem(KEY, left);
    await reload();
    const reloaded = await setup({ route: async () => search, call: async () => complete(), realUuid: true });
    await reloaded.s().open();
    await vi.waitFor(() => expect(reloaded.s().view.messages.at(-1)?.live).toMatchObject({ retry: true }));
    await reloaded.s().choose({ kind: 'retry' });
    expect(reloaded.calls).toHaveLength(1);
    expect(reloaded.s().messages.filter((m) => m.actor === 'user').map((m) => m.text)).toEqual(['serum']);
    expect(reloaded.s().messages.at(-1)?.actor).toBe('bot');
    expect(stored().state.failed).toBeNull();
  });

  it('nothing is stored before the visitor acts: a reload reads a new welcome', async () => {
    const t = await setup();
    await t.s().open('Need help?');
    expect(stored().state).toMatchObject({ contextId: null, messages: [], flow: null, conversation: null });
    await reload();
    expect(useChatbotStore.getState()).toMatchObject({ contextId: null, messages: [] });
    const reloaded = await setup();
    await reloaded.s().open();
    expect(reloaded.lists[0]).toEqual({ contextId: null, language: 'fr' });
    await reloaded.s().send('blah');
    expect(stored().state).toMatchObject({ contextId: 'ctx-1' });
    expect(stored().state.messages?.map((m) => m.text)).toEqual(['Hello', 'blah', 'Sorry?']);
  });

  it('the V1 key is never read', async () => {
    window.localStorage.setItem('dndev-chatbot', JSON.stringify({ state: { guest: 'old' }, version: 3 }));
    await reload();
    const t = await setup();
    expect(t.s()).toMatchObject({ contextId: null, messages: [], userId: null });
  });

  it('an open flow survives a reload, with the unanswered press\'s key', async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 }),
      call: async () => { throw refused(); },
    });
    await toSummary(t);
    await t.s().choose({ kind: 'submit' });
    const key = t.calls[0]?.key;
    await reload();
    const reloaded = await setup();
    expect(reloaded.s().flow).toMatchObject({ at: 'summary', key });
    await reloaded.s().open();
    await reloaded.s().choose({ kind: 'submit' });
    expect(reloaded.calls[0]?.key).toBe(key);
  });
});

describe("signed in: the conversation is the server's (owner 2026-12-10, S1)", () => {
  const stored = () => JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as { state: Partial<ChatbotState> };
  const found = { text: 'Found', cards: { kind: 'product', items: [{ id: 'p1' }] } };
  /** What `search` answered, as sent (the server stores it without `_meta`). */
  const searched: CapabilityResult = {
    resultType: 'complete',
    structuredContent: found,
    actions: [{ name: 'problem' }],
  };
  /** The turns the server stored for « serum »: routed to `search` (which takes the text), then answered. */
  const serumTurns = (rating: ChatRating | null = null): ChatTurn[] => [
    {
      seq: 1,
      at: '2026-12-09T09:00:00.000Z',
      text: null,
      capability: 'search',
      message: { outcome: 'capability', name: 'search', confidence: 0.9 },
      rating: null,
    },
    { seq: 2, at: '2026-12-09T09:00:01.000Z', text: 'serum', capability: 'search', message: searched, rating },
  ];
  /** A page load signed in: the browser holds the account only. */
  const signedIn = (o: Parameters<typeof setup>[0] = {}) => {
    useChatbotStore.setState({ userId: 'u1' });
    return setup(o);
  };
  /** The server: `resume` continues `contextId` with `turns`. */
  const resuming =
    (turns: readonly ChatTurn[], contextId = 'ctx-s') =>
    async (r: ListRequest) =>
      r.resume ? listOf(contextId, { turns }) : listOf(r.contextId ?? 'ctx-new');

  it("rebuilds the server's conversation with the live builder: the same answer (cards, buttons), the visitor's words, the ratings", async () => {
    const live = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9, _meta: { seq: 1 } }),
      call: async () => ({ ...searched, _meta: { seq: 2 } }),
    });
    await live.s().open();
    await live.s().send('serum');
    const { id: _liveId, at: _liveAt, ...answered } = live.s().messages.at(-1)!;
    expect(answered).toMatchObject({ content: found, actions: [{ name: 'problem', title: 'Report a problem' }] });

    window.localStorage.clear();
    await reload();
    const t = await signedIn({ list: resuming(serumTurns('up')) });
    await t.s().open();
    expect(t.lists).toEqual([{ contextId: null, language: 'fr', resume: true }]);
    expect(t.s().contextId).toBe('ctx-s');
    const [said, answer] = t.s().messages;
    expect(t.s().messages).toHaveLength(2);
    expect(said).toMatchObject({ actor: 'user', text: 'serum', seq: 2, at: '2026-12-09T09:00:01.000Z' });
    const { id, at, ...rebuilt } = answer!;
    expect(rebuilt).toEqual(answered);
    expect(at).toBe('2026-12-09T09:00:01.000Z');
    expect(t.s().ratings).toEqual({ [id]: 'up' });
    // the conversation is held now: a re-read never asks for it again
    await t.s().open();
    expect(t.lists.at(-1)).toEqual({ contextId: 'ctx-s', language: 'fr' });
    expect(t.s().messages.map((m) => m.id)).toEqual([said!.id, id]);
  });

  it("a press sends its label (the turn's words), so the rebuilt press has the visitor's bubble", async () => {
    const live = await setup({ route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }) });
    await live.s().open();
    await live.s().choose({ kind: 'action', action: { name: 'search', title: 'Find a product', arguments: { query: 'serum' } } });
    expect(live.calls[0]?.body).toMatchObject({ label: 'Find a product' });
    // a typed message sends none: its words are the routed text
    await live.s().send('cream');
    expect(live.calls).toHaveLength(2);
    expect(live.calls[1]?.body).not.toHaveProperty('label');

    window.localStorage.clear();
    await reload();
    const pressed: ChatTurn = { seq: 1, at: '2026-12-09T09:00:00.000Z', text: 'Find a product', capability: 'search', message: searched, rating: null };
    const t = await signedIn({ list: resuming([pressed]) });
    await t.s().open();
    expect(t.s().messages).toMatchObject([
      { actor: 'user', text: 'Find a product' },
      { actor: 'bot', content: found },
    ]);
  });

  it('rebuilt messages show at once, never typed again, whatever the server\'s clock', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      // the server's clock a minute ahead of the browser's
      const ahead = serumTurns().map((turn) => ({ ...turn, at: '2026-12-09T10:01:00.000Z' }));
      const t = await signedIn({ list: resuming(ahead) });
      await t.s().open();
      await settled();
      expect(t.s().view.loading).toBe(false);
      expect(t.s().view.messages.map((m) => [m.actor, m.text])).toEqual([
        ['user', 'serum'],
        ['bot', undefined],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('nothing of a signed-in conversation is stored in the browser; a reload reads it from the server', async () => {
    const t = await signedIn({ list: resuming([]) });
    await t.s().open();
    await t.s().send('blah');
    expect(t.s().messages.map((m) => m.text)).toEqual(['Hello', 'blah', 'Sorry?']);
    expect(stored().state).toEqual({ userId: 'u1' });
    await reload();
    expect(useChatbotStore.getState()).toMatchObject({ userId: 'u1', contextId: null, messages: [] });
    const reloaded = await setup({ list: resuming(serumTurns()) });
    await reloaded.s().open();
    expect(reloaded.lists[0]).toEqual({ contextId: null, language: 'fr', resume: true });
    expect(reloaded.s().messages.map((m) => m.text)).toEqual(['serum', undefined]);
  });

  it('« New » then a reload continues the new conversation: it is theirs at once', async () => {
    let current = 'ctx-s';
    let turns = serumTurns();
    const server = async (r: ListRequest) => {
      if (r.restart) {
        current = 'ctx-new';
        turns = [];
      }
      return r.resume || r.restart ? listOf(current, r.resume ? { turns } : {}) : listOf(r.contextId ?? current);
    };
    const t = await signedIn({ list: server });
    await t.s().open();
    expect(t.s().messages).toHaveLength(2);
    await t.s().restart();
    expect(t.lists.at(-1)).toMatchObject({ contextId: null, restart: true });
    expect(t.s().contextId).toBe('ctx-new');
    expect(t.s().messages.map((m) => m.text)).toEqual(['Hello']);
    await reload();
    const reloaded = await setup({ list: server });
    await reloaded.s().open();
    expect(reloaded.lists[0]).toEqual({ contextId: null, language: 'fr', resume: true });
    expect(reloaded.s().contextId).toBe('ctx-new');
    expect(reloaded.s().messages.map((m) => m.text)).toEqual(['Hello']);
  });

  it("a sign-out drops the account's conversation: a new guest one, empty, with the welcome", async () => {
    const t = await signedIn({
      list: async (r) => (r.resume ? listOf('ctx-s', { turns: serumTurns('down') }) : listOf(r.contextId ?? 'ctx-guest')),
    });
    await t.s().open();
    expect(t.s().messages).toHaveLength(2);
    await t.s().setUser(null);
    expect(t.lists.at(-1)).toEqual({ contextId: null, language: 'fr' });
    expect(t.s()).toMatchObject({ userId: null, contextId: 'ctx-guest', ratings: {}, flow: null });
    expect(t.s().messages.map((m) => m.text)).toEqual(['Hello']);
    expect(stored().state).toMatchObject({ userId: null, contextId: null, messages: [] });
  });

  it("a sign-in continues the guest's conversation the server adopted, from its stored turns; the guest copy is cleared", async () => {
    const adopted: ChatTurn[] = [
      {
        seq: 1,
        at: '2026-12-09T09:30:00.000Z',
        text: 'blah',
        capability: null,
        message: { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true },
        rating: null,
      },
    ];
    const t = await setup({ list: async (r) => listOf(r.contextId ?? 'ctx-g', r.resume ? { turns: adopted } : {}) });
    await t.s().open();
    await t.s().send('blah');
    expect(stored().state).toMatchObject({ contextId: 'ctx-g' });
    await t.s().setUser('u1');
    expect(t.lists.at(-1)).toEqual({ contextId: 'ctx-g', language: 'fr', resume: true });
    expect(t.s().contextId).toBe('ctx-g');
    expect(t.s().messages).toMatchObject([
      { actor: 'user', text: 'blah', seq: 1 },
      { actor: 'bot', text: 'Sorry?', seq: 1 },
    ]);
    expect(stored().state).toEqual({ userId: 'u1' });
  });

  it("a guest never asks for the server's copy: open, a call's re-read and « New » send no resume", async () => {
    const t = await setup({
      route: async () => ({ outcome: 'capability', name: 'search', confidence: 0.9 }),
      list: async (r) => listOf(r.contextId ?? 'ctx-1', { turns: serumTurns() }),
    });
    await t.s().open();
    await t.s().send('serum');
    await t.s().restart();
    expect(t.lists.length).toBeGreaterThanOrEqual(3);
    expect(t.lists.every((r) => r.resume === undefined)).toBe(true);
    expect(t.lists.at(-1)).toEqual({ contextId: null, language: 'fr', restart: true });
  });
});
