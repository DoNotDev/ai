// packages/features/ai/src/chatbot/store/__tests__/createStore.test.ts
// The store factory (decision 2026-12-13-ai-admin-console D19): each store is independent (its
// own state, its own conversation, nothing stored, no tab sync), never the page's bot unless
// asked to register, and one runtime object per store. The page's singleton keeps its own tests
// (store.test.ts): built from this factory, its behaviour is unchanged.
// File arguments (MCP files extension): a files step is asked up front even when optional;
// `upload_required` sends each picked file to its target (`transport.upload`), then the same call
// again with the state and key; the flow keeps the state for its later calls (no second upload);
// a file no longer picked reopens its step.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DoNotDevError } from '@donotdev/core';
import type { CapabilityCall, CapabilityCard, CapabilityResult, ListRequest, ListResult, RouteRequest } from '@donotdev/core';

const registered = vi.hoisted(() => ({ calls: [] as unknown[] }));

// Pacing has its own tests (helpers, store): here every message shows at once.
vi.mock('../../react/helpers', async (original) => ({
  ...(await original<typeof import('../../react/helpers')>()),
  getPaceDelay: () => 0,
}));

vi.mock('../../runtime', async (original) => ({
  ...(await original<typeof import('../../runtime')>()),
  registerChatbotRuntime: (runtime: unknown) => registered.calls.push(runtime),
}));

import { chatbotRuntimeOf, createChatbotStore } from '../createStore';
import type { ChatbotStore, ChatbotTransport } from '../types';

function listOf(contextId: string): ListResult {
  return {
    contextId,
    capabilities: [],
    welcome: { text: `Hello ${contextId}`, actions: [] },
    typing: true,
    settings: { invalidAnswerLimit: 3, textMax: 300, historyItemsMax: 3, historyTextMax: 100, formats: {} },
  };
}

/** A fake server issuing its own contexts (`prefix-1`, `prefix-2`...), recording what it got. */
function server(prefix: string) {
  let issued = 0;
  const lists: ListRequest[] = [];
  const routes: RouteRequest[] = [];
  const transport: ChatbotTransport = {
    list: async (request) => {
      lists.push(request);
      return listOf(request.contextId ?? `${prefix}-${++issued}`);
    },
    route: async (request) => {
      routes.push(request);
      return { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true };
    },
    call: async (_name: string, _body: CapabilityCall): Promise<CapabilityResult> => ({
      resultType: 'complete',
      structuredContent: {},
    }),
    upload: async () => undefined,
  };
  return { transport, lists, routes };
}

function configured(store: ChatbotStore, transport: ChatbotTransport) {
  store.getState().configure({
    transport,
    language: () => 'en',
    context: () => ({ page: '/' }),
    browser: () => undefined,
  });
  return store;
}

beforeEach(() => {
  window.localStorage.clear();
  registered.calls = [];
});

describe('createChatbotStore', () => {
  it('builds independent stores: their own context, messages and requests', async () => {
    const a = server('a');
    const b = server('b');
    const one = configured(createChatbotStore(), a.transport);
    const two = configured(createChatbotStore(), b.transport);
    expect(one).not.toBe(two);

    await one.getState().open();
    await one.getState().send('first');
    expect(one.getState().contextId).toBe('a-1');
    expect(one.getState().messages.map((m) => m.text)).toEqual(['Hello a-1', 'first', 'Sorry?']);
    // the other store saw nothing of it
    expect(two.getState().contextId).toBeNull();
    expect(two.getState().messages).toEqual([]);
    expect(b.lists).toEqual([]);

    await two.getState().open();
    expect(two.getState().contextId).toBe('b-1');
    expect(one.getState().contextId).toBe('a-1');
    expect(a.routes.map((r) => r.text)).toEqual(['first']);
    expect(b.routes).toEqual([]);
  });

  it('keeps an independent store in memory: nothing stored in the browser, even once acted', async () => {
    const store = configured(createChatbotStore(), server('m').transport);
    await store.getState().open();
    await store.getState().send('hello');
    expect(store.getState().messages.length).toBeGreaterThan(1);
    expect(window.localStorage.length).toBe(0);
  });

  it('builds its view per store: one store held busy never locks another', async () => {
    let release: () => void = () => undefined;
    const slow: ChatbotTransport = {
      ...server('s').transport,
      list: (request) =>
        new Promise((resolve) => {
          release = () => resolve(listOf(request.contextId ?? 's-1'));
        }),
    };
    const held = configured(createChatbotStore(), slow);
    const free = configured(createChatbotStore(), server('f').transport);
    const opening = held.getState().open();
    await free.getState().open();
    await vi.waitFor(() => expect(free.getState().view.messages.map((m) => m.text)).toEqual(['Hello f-1']));
    expect(held.getState().busy).toBe(true);
    expect(free.getState().busy).toBe(false);
    release();
    await opening;
    expect(held.getState().busy).toBe(false);
  });

  it('never registers as the page bot unless asked', () => {
    createChatbotStore();
    expect(registered.calls).toEqual([]);
    const page = createChatbotStore({ persist: 'dndev-test-page-bot', register: true });
    expect(registered.calls).toEqual([chatbotRuntimeOf(page)]);
  });

  it('gives one runtime per store: the store and its selector, the same object each time', () => {
    const store = createChatbotStore();
    const runtime = chatbotRuntimeOf(store);
    expect(runtime.store).toBe(store);
    expect(chatbotRuntimeOf(store)).toBe(runtime);
    expect(chatbotRuntimeOf(createChatbotStore())).not.toBe(runtime);
    expect(runtime.select(store.getState(), 'conversationId')).toBeNull();
  });
});

describe('file arguments (upload_required)', () => {
  const photoRule = { accept: ['image/jpeg'], maxSize: 100 };
  const report: CapabilityCard = {
    name: 'report',
    title: 'Report',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', title: 'What happened?' },
        photos: { type: 'array', title: 'Photos', maxItems: 2, items: { type: 'object', 'x-mcp-file': photoRule } },
      },
      required: ['text'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    fill: {},
  };
  const jpeg = (name: string) => new File([new Uint8Array(5)], name, { type: 'image/jpeg' });
  const target = (fileId: string) => ({ fileId, url: `https://storage.test/${fileId}`, headers: { 'Content-Type': 'image/jpeg' }, credentials: 'omit' as const });

  /** A store on a server with the `report` card; `answers` serve its calls in order. */
  async function started(answers: ((body: CapabilityCall) => CapabilityResult | Promise<CapabilityResult>)[], card: CapabilityCard = report) {
    const calls: { name: string; body: CapabilityCall; key: string | undefined }[] = [];
    const upload = vi.fn(async () => undefined);
    const transport: ChatbotTransport = {
      ...server('f').transport,
      list: async (request) => ({ ...listOf(request.contextId ?? 'f-1'), capabilities: [card] }),
      call: async (name, body, key) => {
        calls.push({ name, body, key });
        const next = answers[calls.length - 1];
        if (!next) throw new Error('unexpected call');
        return next(body);
      },
      upload,
    };
    const store = configured(createChatbotStore(), transport);
    await store.getState().open();
    await store.getState().choose({ kind: 'action', action: { name: card.name, arguments: { text: 'broken' } } });
    return { store, calls, upload, s: () => store.getState() };
  }
  const idsOf = (body: CapabilityCall) => (body.arguments.photos as { id: string }[]).map((ref) => ref.id);
  const uploadRequired = (state: string) => (body: CapabilityCall): CapabilityResult => ({
    resultType: 'upload_required',
    uploads: idsOf(body).map(target),
    requestState: state,
  });
  const done = (): CapabilityResult => ({ resultType: 'complete', structuredContent: {} });
  const asksFor = (): CapabilityResult => ({
    resultType: 'input_required',
    inputRequests: {
      more: {
        method: 'elicitation/create',
        params: {
          mode: 'form',
          message: 'More?',
          requestedSchema: { type: 'object', properties: { extra: { type: 'string', title: 'Extra' } }, required: ['extra'] },
        },
      },
    },
  });

  it('a files step is asked up front even when optional; it is no typed answer', async () => {
    const t = await started([]);
    expect(t.s().flow?.steps.map((step) => [step.field, step.kind, step.required])).toEqual([
      ['text', 'text', true],
      ['photos', 'files', false],
    ]);
    expect(t.s().flow?.at).toBe(1);
    expect(t.s().view.canType).toBe(false);
    // skipping an optional files step goes on to the summary with no photos
    await t.s().choose({ kind: 'skip' });
    expect(t.s().flow).toMatchObject({ at: 'summary' });
    expect(t.s().flow?.arguments.photos).toBeUndefined();
  });

  it('uploads each picked file to its target, then repeats the call with the state and the same key', async () => {
    const t = await started([uploadRequired('state-1'), done]);
    const [a, b] = [jpeg('a.jpg'), jpeg('b.jpg')];
    await t.s().choose({ kind: 'option', value: [a, b] });
    expect(t.s().flow?.at).toBe('summary');
    await t.s().choose({ kind: 'submit' });

    expect(t.calls).toHaveLength(2);
    const [first, second] = t.calls;
    // the call carries references, never bytes
    expect(first!.body.arguments.photos).toMatchObject([
      { name: 'a.jpg', mimeType: 'image/jpeg', size: 5 },
      { name: 'b.jpg', mimeType: 'image/jpeg', size: 5 },
    ]);
    const ids = idsOf(first!.body);
    expect(t.upload).toHaveBeenCalledTimes(2);
    expect(t.upload).toHaveBeenCalledWith(target(ids[0]!), a);
    expect(t.upload).toHaveBeenCalledWith(target(ids[1]!), b);
    expect(second!.body).toEqual({ ...first!.body, requestState: 'state-1' });
    expect(second!.key).toBe(first!.key);
    expect(first!.key).toBeTruthy();
    expect(t.s().flow).toBeNull();
  });

  it('a field that takes one file sends one reference, not an array', async () => {
    const single: CapabilityCard = {
      ...report,
      name: 'single',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string' }, photo: { type: 'object', 'x-mcp-file': photoRule } },
        required: ['text'],
      },
    };
    const t = await started([done], single);
    expect(t.s().flow?.steps[1]).toMatchObject({ field: 'photo', kind: 'files', max: 1 });
    await t.s().choose({ kind: 'option', value: [jpeg('a.jpg')] });
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[0]!.body.arguments.photo).toMatchObject({ name: 'a.jpg', mimeType: 'image/jpeg', size: 5 });
    expect(Array.isArray(t.calls[0]!.body.arguments.photo)).toBe(false);
  });

  it('after the upload the flow keeps the state: the next call of the flow sends it, no second upload', async () => {
    const t = await started([uploadRequired('state-1'), asksFor, done]);
    await t.s().choose({ kind: 'option', value: [jpeg('a.jpg')] });
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow).toMatchObject({ source: 'input_required', requestState: 'state-1' });
    await t.s().send('more text');
    expect(t.s().flow?.at).toBe('summary');
    await t.s().choose({ kind: 'submit' });

    expect(t.calls).toHaveLength(3);
    expect(t.calls[2]!.body.requestState).toBe('state-1');
    expect(t.calls[2]!.body.arguments).toMatchObject({ extra: 'more text', photos: t.calls[0]!.body.arguments.photos });
    expect(t.upload).toHaveBeenCalledTimes(1);
  });

  it('a network failure on the repeated call keeps the flow with its key and state; the retry sends the state, no upload', async () => {
    const down = new DoNotDevError('offline', 'unavailable');
    const t = await started([uploadRequired('state-1'), () => { throw down; }, done]);
    await t.s().choose({ kind: 'option', value: [jpeg('a.jpg')] });
    await t.s().choose({ kind: 'submit' });
    expect(t.s().messages.at(-1)).toMatchObject({ error: 'network' });
    expect(t.s().flow).toMatchObject({ at: 'summary', requestState: 'state-1', key: t.calls[0]!.key });

    await t.s().choose({ kind: 'submit' });
    expect(t.calls).toHaveLength(3);
    expect(t.calls[2]).toMatchObject({ key: t.calls[0]!.key, body: { requestState: 'state-1' } });
    expect(t.upload).toHaveBeenCalledTimes(1);
    expect(t.s().flow).toBeNull();
  });

  it('answering the files step again drops the state: new files go up', async () => {
    const t = await started([uploadRequired('state-1'), () => { throw new DoNotDevError('offline', 'unavailable'); }, uploadRequired('state-2'), done]);
    await t.s().choose({ kind: 'option', value: [jpeg('a.jpg')] });
    await t.s().choose({ kind: 'submit' });
    expect(t.s().flow?.requestState).toBe('state-1');
    await t.s().edit('photos');
    await t.s().choose({ kind: 'option', value: [jpeg('c.jpg')] });
    expect(t.s().flow?.requestState).toBeUndefined();
    await t.s().choose({ kind: 'submit' });
    expect(t.calls[2]!.body.requestState).toBeUndefined();
    expect(t.calls[3]!.body.requestState).toBe('state-2');
    expect(t.upload).toHaveBeenCalledTimes(2);
  });

  it('a file no longer here (picked before a reload) reopens its step as invalid file, no key, the answer dropped', async () => {
    const t = await started([(body) => ({ resultType: 'upload_required', uploads: [target('ghost')], requestState: idsOf(body)[0]! })]);
    const flow = t.s().flow!;
    t.store.setState({
      flow: {
        ...flow,
        at: 'summary',
        key: null,
        arguments: { ...flow.arguments, photos: [{ id: 'ghost', name: 'a.jpg', mimeType: 'image/jpeg', size: 5 }] },
      },
    });
    await t.s().choose({ kind: 'submit' });
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.calls).toHaveLength(1);
    expect(t.s().flow).toMatchObject({ at: 1, key: null });
    expect(t.s().flow?.steps[1]).toMatchObject({ field: 'photos', invalid: 'file' });
    expect(t.s().flow?.arguments).toEqual({ text: 'broken' });
    expect(t.s().flow).not.toHaveProperty('requestState');
  });
});
