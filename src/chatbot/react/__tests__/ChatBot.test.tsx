// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.test.tsx
// The widget on the store, against a fake transport of the `ai` function: the welcome, typed
// routing, the window mounted once the first list is in (its header final from its first frame,
// the placeholder panel until then), a writing flow up to [Envoyer], a server question (`input_required`), [Annuler], a
// rating, History with its ratings, a browser capability shown as a button and run only by the
// visitor's press, menus under their message with the press's pencil, delivery ticks, a failure
// as the bot's bubble, the typing limit notice, and what the window offers while the bot works
// (typing dots, no old buttons, every control off but close, the field keeping its focus;
// [Envoyer] locked; a press after a failure reuses its key), a step shown only whole (owner rule
// 2026-12-10), a step answered locally (never busy), a completed send (closed, one bubble with
// « Anything else? »), and an answer edited in place, inside its bubble.

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext, DoNotDevError, useOverlayStore } from '@donotdev/core';
import type {
  CapabilityCall,
  CapabilityCard,
  CapabilityResult,
  ListResult,
  RouteResult,
} from '@donotdev/core';

const fake = vi.hoisted(() => ({
  /** Replaces the list's capabilities. */
  capabilities: null as null | CapabilityCard[],
  route: null as null | ((text: string) => RouteResult | Promise<RouteResult>),
  call: null as null | ((name: string, body: CapabilityCall) => CapabilityResult | Promise<CapabilityResult>),
  calls: [] as { name: string; body: CapabilityCall; key: string | undefined }[],
  routes: [] as string[],
  /** Held: the list read waits for it (the server's first list still on its way). */
  listGate: null as null | Promise<void>,
  /** The list read fails with it (the `ai` function down). */
  listError: null as null | Error,
}));

vi.mock('../../store/transport', () => ({
  createCallableTransport: () => ({
    list: async (r: { contextId: string | null }): Promise<ListResult> => {
      if (fake.listGate) await fake.listGate;
      if (fake.listError) throw fake.listError;
      return listOf(r.contextId ?? 'ctx-1');
    },
    route: async (r: { text: string }): Promise<RouteResult> => {
      fake.routes.push(r.text);
      return fake.route
        ? fake.route(r.text)
        : { outcome: 'offtopic', text: 'Sorry?', actions: [], typing: true };
    },
    call: async (name: string, body: CapabilityCall, key?: string): Promise<CapabilityResult> => {
      fake.calls.push({ name, body, key });
      return fake.call
        ? fake.call(name, body)
        : { resultType: 'complete', structuredContent: {}, _meta: { seq: fake.calls.length + 10 } };
    },
  }),
}));
// A guest (no @donotdev/auth in this test).
vi.mock('../visitor', () => ({ useChatbotUserId: () => null }));
// Pacing has its own tests (helpers, store): here every message shows at once, `loading` while busy.
vi.mock('../helpers', async (original) => ({
  ...(await original<typeof import('../helpers')>()),
  getPaceDelay: () => 0,
}));

import { registerChatbotHost, registerChatbotLauncher } from '../../host';
import { useChatbotStore } from '../../store/store';
import { ChatBotMount } from '../../ChatBotMount';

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
      note: { type: 'string', title: 'Note' },
    },
    required: ['text', 'kind'],
  },
  annotations: WRITE,
  fill: { text: 'message' },
  doneText: 'Received',
};
const orders: CapabilityCard = {
  name: 'orders',
  title: 'My orders',
  inputSchema: { type: 'object', properties: {} },
  annotations: READ,
  fill: {},
};
const openCart: CapabilityCard = {
  name: 'openCart',
  title: 'Open the cart',
  inputSchema: { type: 'object', properties: {} },
  annotations: READ,
  fill: {},
  browser: true,
};
const history: CapabilityCard = {
  name: 'history',
  title: 'My conversations',
  inputSchema: { type: 'object', properties: {} },
  annotations: READ,
  fill: {},
};
const rate: CapabilityCard = {
  name: 'rate',
  title: 'Rate the answer',
  inputSchema: { type: 'object', properties: { seq: { type: 'integer' }, value: { type: 'string' } }, required: ['seq'] },
  annotations: WRITE,
  fill: {},
};

function listOf(contextId: string): ListResult {
  return {
    contextId,
    capabilities: fake.capabilities ?? [problem, orders, openCart, history, rate],
    welcome: { text: 'Hello', actions: [{ name: 'problem' }, { name: 'openCart' }] },
    typing: true,
    settings: { invalidAnswerLimit: 3, textMax: 300, historyItemsMax: 3, historyTextMax: 100, formats: {} },
  };
}

const openCartHandler = vi.fn();

const withBot = (children: React.ReactNode) => (
  <AppConfigContext.Provider value={{ ai: { chatbot: { bot: 'shop' } } }}>{children}</AppConfigContext.Provider>
);

/** The panel's buttons with this text (replies, chips). */
const buttons = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].filter(
    (b) => b.textContent === text
  );
const press = async (text: string) => {
  await waitFor(() => expect(buttons(text)).toHaveLength(1));
  await act(async () => {
    fireEvent.click(buttons(text)[0]!);
    await new Promise((r) => setTimeout(r, 20));
  });
};
const logText = () => document.querySelector('[role=log]')?.textContent ?? '';
const type = async (text: string) => {
  const field = document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea');
  await waitFor(() => expect(field?.disabled).toBe(false));
  await act(async () => {
    fireEvent.change(field!, { target: { value: text } });
    field!.value = text;
    fireEvent.keyDown(field!, { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 20));
  });
};

/** The bot mounted, its panel open on the welcome. */
async function openBot() {
  const view = render(withBot(<ChatBotMount />));
  await waitFor(() => expect(logText()).toContain('Hello'), { timeout: 5000 });
  return view;
}

beforeEach(() => {
  registerChatbotLauncher({ label: 'l', avatar: () => null });
  registerChatbotHost(() => ({
    browser: { openCart: openCartHandler },
    widget: { defaultOpen: true },
  }));
  fake.capabilities = null;
  fake.route = null;
  fake.call = null;
  fake.calls = [];
  fake.routes = [];
  fake.listGate = null;
  fake.listError = null;
  openCartHandler.mockClear();
  window.localStorage.clear();
  useChatbotStore.setState(useChatbotStore.getInitialState(), true);
});

afterEach(() => {
  // a docked panel survives navigation (`closeAll`): closed here so each test opens its own
  act(() => useOverlayStore.getState().closeChat());
  cleanup();
  window.sessionStorage.clear();
});

describe('ChatBot widget on the store', () => {
  it('welcome: the bot\'s first message in the transcript, its buttons under it, titled from the list', async () => {
    await openBot();
    expect(logText()).toContain('Hello');
    // one layout (W8): the welcome is a bubble like any bot message
    expect(document.querySelector('[role=log] article[data-actor=bot]')?.textContent).toContain('Hello');
    expect(buttons('Report a problem')).toHaveLength(1);
    expect(buttons('Open the cart')).toHaveLength(1);
    expect(document.querySelector('header button[aria-label="chatbot.history.open"]')).not.toBeNull();
  });

  it('the window waits for the first list behind the placeholder panel: its header is final from its first frame (History never pops in)', async () => {
    let release!: () => void;
    fake.listGate = new Promise((resolve) => (release = resolve));
    const historyShown: boolean[] = [];
    const record = () => {
      const header = document.querySelector('[role=dialog] header');
      if (header) historyShown.push(header.querySelector('button[aria-label="chatbot.history.open"]') !== null);
    };
    const observer = new MutationObserver(record);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    try {
      render(withBot(<ChatBotMount />));
      // the list on its way: the placeholder panel with the dots, no window
      await waitFor(() => expect(document.querySelector('[aria-busy="true"] [role=img]')).not.toBeNull(), {
        timeout: 5000,
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(document.querySelector('[role=dialog]')).toBeNull();
      await act(async () => {
        release();
        await fake.listGate;
      });
      await waitFor(() => expect(logText()).toContain('Hello'), { timeout: 5000 });
      record();
      expect(historyShown.length).toBeGreaterThan(0);
      expect(historyShown.every(Boolean)).toBe(true);
      expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    } finally {
      observer.disconnect();
    }
  });

  it('the first list not read (the function crashed): the window says the assistant is unavailable, with a retry; the retry reads it again', async () => {
    fake.listError = new DoNotDevError('crashed', 'unknown', { details: { serverCode: 'WORKER_ERROR' } });
    render(withBot(<ChatBotMount />));
    await waitFor(() => expect(logText()).toContain('chatbot.unavailable.text'), { timeout: 5000 });
    // no typing dots: nothing is coming; the field stays closed
    expect(document.querySelector('[role=dialog] [role=img][aria-label="chatbot.status.typing"]')).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')?.disabled).toBe(true);
    fake.listError = null;
    await press('chatbot.unavailable.retry');
    await waitFor(() => expect(logText()).toContain('Hello'), { timeout: 5000 });
    expect(logText()).not.toContain('chatbot.unavailable.text');
    expect(buttons('Report a problem')).toHaveLength(1);
  });

  it('with on-device dictation the empty field shows the mic from the first frame: never a send arrow swapped for it', async () => {
    const scope = globalThis as { SpeechRecognition?: unknown };
    scope.SpeechRecognition = class {
      static available = () => Promise.resolve('available');
    };
    const labels = new Set<string>();
    const record = () => {
      for (const b of document.querySelectorAll('[role=dialog] button')) {
        const label = b.getAttribute('aria-label') ?? '';
        if (label === 'chatbot.send' || label === 'chatbot.dictation.start') labels.add(label);
      }
    };
    const observer = new MutationObserver(record);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    try {
      await openBot();
      record();
      expect([...labels]).toEqual(['chatbot.dictation.start']);
    } finally {
      observer.disconnect();
      delete scope.SpeechRecognition;
    }
  });

  /** Mounts the widget with a teaser, waits for its bubble and clicks it: the panel opens on the hint. */
  async function openFromTeaser(actions?: { name: string; title?: string }[]) {
    registerChatbotHost(() => ({
      browser: { openCart: openCartHandler },
      widget: { teaser: { text: 'shop:hint', delayMs: 0, ...(actions ? { actions } : {}) } },
    }));
    render(withBot(<ChatBotMount />));
    const hint = () =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('hint'));
    await waitFor(() => expect(hint()).toBeDefined(), { timeout: 3000 });
    await act(async () => {
      fireEvent.click(hint()!);
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(useChatbotStore.getState().status).toBe('ready'), { timeout: 5000 });
  }

  it("the hint on screen when the panel opens is the bot's only opening: no welcome (W8)", async () => {
    await openFromTeaser();
    const bots = [...document.querySelectorAll('[role=log] article[data-actor=bot]')].map((a) => a.textContent ?? '');
    expect(bots).toHaveLength(1);
    expect(bots[0]).toContain('hint');
    expect(logText()).not.toContain('Hello');
    // stored as shown, no server turn
    expect(useChatbotStore.getState().messages).toHaveLength(1);
    expect(useChatbotStore.getState().messages[0]).toMatchObject({ actor: 'bot', hint: true });
    expect(useChatbotStore.getState().messages[0]?.seq).toBeUndefined();
  });

  it("the teaser's buttons show under the hint, their titles translated, an untitled one the capability's", async () => {
    await openFromTeaser([{ name: 'orders', title: 'shop:chat.orders' }, { name: 'problem' }]);
    await waitFor(() => expect(useChatbotStore.getState().messages[0]?.actions).toBeDefined());
    // the key went through `t` (the test's `t` only drops the namespace, or returns the key)
    const [orders, problem] = useChatbotStore.getState().messages[0]?.actions ?? [];
    expect(orders?.title).toMatch(/chat\.orders$/);
    expect(orders?.title).not.toBe(undefined);
    expect(problem).toMatchObject({ name: 'problem', title: 'Report a problem' });
    expect(buttons(orders!.title!)).toHaveLength(1);
    expect(buttons('Report a problem')).toHaveLength(1);
    expect(logText()).not.toContain('Hello');
  });

  describe('a problem starts from its order', () => {
    const claim: CapabilityCard = {
      ...problem,
      inputSchema: {
        type: 'object',
        properties: {
          purchase: {
            type: 'string',
            title: 'Which order?',
            oneOf: ['o1', 'o2'].map((id) => ({ const: id, title: `Order ${id}` })),
          },
          kind: {
            type: 'string',
            title: 'Kind',
            oneOf: [{ const: 'damaged', title: 'Damaged' }, { const: 'missing', title: 'Missing' }],
            'x-links': [{ title: 'Track the parcel', url: 'https://track.test/2', 'x-when': { purchase: ['o2'], kind: ['missing'] } }],
          },
          photos: {
            type: 'array',
            title: 'Photos',
            maxItems: 2,
            items: { type: 'object', 'x-mcp-file': { accept: ['image/jpeg'], maxSize: 100 } },
          },
          note: { type: 'string', title: 'Notes', 'x-required-when': { kind: ['other'] } },
        },
        required: ['purchase', 'kind'],
      },
      form: true,
      fill: {},
    };

    /** The dropdown of a question of the form. */
    const selectOf = (question: string) =>
      [...document.querySelectorAll<HTMLElement>('[role=group] [role=combobox]')].find(
        (el) => el.getAttribute('aria-label') === question
      )!;
    /** Opens a question's dropdown and picks `option`, with the keyboard. */
    const choose = async (question: string, option: string) => {
      Element.prototype.scrollIntoView ??= () => {};
      await act(async () => {
        fireEvent.keyDown(selectOf(question), { key: 'Enter' });
      });
      await act(async () => {
        fireEvent.keyDown([...document.querySelectorAll('[role=option]')].find((el) => el.textContent === option)!, { key: 'Enter' });
      });
    };

    it('one form: every question on one card, the sent report, then its answer', async () => {
      fake.capabilities = [claim];
      await openBot();
      await press('Report a problem');
      await waitFor(() => expect(selectOf('Which order?')).toBeTruthy());
      const form = document.querySelector<HTMLElement>('[role=group]')!;
      expect(form.textContent).toContain('Which order?');
      expect(form.textContent).toContain('Notes (chatbot.step.optional)');
      expect(buttons('chatbot.step.submit')[0]!.disabled).toBe(false);
      // too early: what is missing is said, nothing sent
      await press('chatbot.step.submit');
      expect(form.querySelectorAll('[role=alert]')).toHaveLength(2);
      expect(fake.calls).toHaveLength(0);

      await choose('Which order?', 'Order o2');
      expect(form.querySelector('a')).toBeNull();
      await choose('Kind', 'Missing');
      // its tracking is reminded, in a new tab; the form is sent all the same (below)
      const track = form.querySelector('a')!;
      expect([track.textContent, track.href, track.target]).toEqual(['Track the parcel', 'https://track.test/2', '_blank']);
      expect(selectOf('Which order?').textContent).toContain('Order o2');
      expect(form.querySelectorAll('[role=alert]')).toHaveLength(0);
      // photos: kept while the rest changes, taken back by a press
      const photo = new File([new Uint8Array(5)], 'box.jpg', { type: 'image/jpeg' });
      await act(async () => {
        fireEvent.change(form.querySelector<HTMLInputElement>('input[type=file]')!, { target: { files: [photo] } });
      });
      await waitFor(() => expect(buttons('box.jpgchatbot.picked')).toHaveLength(1));
      await press('box.jpgchatbot.picked');
      expect(buttons('box.jpgchatbot.picked')).toHaveLength(0);
      const note = form.querySelector('textarea')!;
      await act(async () => {
        fireEvent.change(note, { target: { value: 'One jar short' } });
      });
      expect(note.value).toBe('One jar short');
      // the send fails: said next to [Envoyer], everything kept for another press
      fake.call = () => {
        throw new DoNotDevError('crashed', 'unknown', { details: { serverCode: 'WORKER_ERROR' } });
      };
      await press('chatbot.step.submit');
      await waitFor(() => expect(document.querySelector('[role=group] [role=alert]')?.textContent).toBe('chatbot.error.server'));
      expect(document.querySelector<HTMLTextAreaElement>('[role=group] textarea')!.value).toBe('One jar short');
      fake.call = null;
      fake.calls = [];
      await press('chatbot.step.submit');
      await waitFor(() => expect(fake.calls).toHaveLength(1));
      expect(fake.calls[0]!.body.arguments).toEqual({ purchase: 'o2', kind: 'missing', note: 'One jar short' });
      await waitFor(() => expect(document.querySelector('[role=group] textarea')).toBeNull());
      expect(logText()).toContain('One jar short');
    });

    it("the page's startChat opens the window on the action once the list is in, pressed once", async () => {
      fake.capabilities = [claim];
      registerChatbotHost(() => ({ widget: {} }));
      let release = () => {};
      fake.listGate = new Promise((resolve) => (release = resolve));
      render(withBot(<ChatBotMount />));
      await act(async () => {
        useOverlayStore.getState().startChat({ name: 'problem', arguments: { purchase: 'o1' } });
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(useChatbotStore.getState().flow).toBeNull();
      await act(async () => {
        release();
        await new Promise((r) => setTimeout(r, 20));
      });
      await waitFor(() => expect(useChatbotStore.getState().flow).toMatchObject({ capability: 'problem', arguments: { purchase: 'o1' } }));
      expect(useOverlayStore.getState().chatStart).toBeNull();
      // its order is said, not asked
      await waitFor(() => expect(selectOf('Kind')).toBeTruthy());
      expect(logText()).toContain('Order o1');
      expect(selectOf('Which order?')).toBeUndefined();
    });
  });

  it('typed text is routed: a read-only capability is called and its answer shown', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'orders', confidence: 0.9 });
    fake.call = () => ({ resultType: 'complete', structuredContent: { text: 'Your order shipped' }, _meta: { seq: 2 } });
    await openBot();
    await type('where is my order');
    expect(fake.routes).toEqual(['where is my order']);
    await waitFor(() => expect(logText()).toContain('Your order shipped'));
    expect(fake.calls.map((c) => c.name)).toEqual(['orders']);
  });

  it('a writing flow: steps as the bot question with reply pills, the summary with its pencils, then [Envoyer]', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    fake.call = () => ({ resultType: 'complete', structuredContent: {}, _meta: { seq: 3 } });
    await openBot();
    await type('my parcel is damaged');
    // The first open step (text was filled from the message): its question and options.
    await waitFor(() => expect(logText()).toContain('Kind'));
    expect(buttons('chatbot.step.cancel')).toHaveLength(1);
    // Required fields only are asked up front (an optional one comes with `input_required`).
    await press('Damaged');
    await waitFor(() => expect(logText()).toContain('chatbot.step.summary'));
    expect(logText()).toContain('What happened?: my parcel is damaged');
    expect(logText()).toContain('Kind: Damaged');
    expect(document.querySelectorAll('[role=log] button[aria-label="chatbot.changeAnswer"]').length).toBe(2);
    // Nothing is sent before [Envoyer].
    expect(fake.calls).toEqual([]);
    await press('chatbot.step.submit');
    await waitFor(() => expect(logText()).toContain('Received'));
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({
      name: 'problem',
      body: { arguments: { text: 'my parcel is damaged', kind: 'damaged' } },
    });
    expect(fake.calls[0]!.key).toEqual(expect.any(String));
  });

  it('several answers, then photos: one row of actions, [Valider] off until a pick, in the place of [Passer] on an optional step', async () => {
    fake.capabilities = [
      {
        ...problem,
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', title: 'What happened?' },
            items: {
              type: 'array',
              title: 'Which items?',
              items: { type: 'string', oneOf: [{ const: 'a', title: 'Cream' }, { const: 'b', title: 'Serum' }] },
            },
            photos: {
              type: 'array',
              title: 'Photos',
              maxItems: 2,
              items: { type: 'object', 'x-mcp-file': { accept: ['image/jpeg'], maxSize: 100 } },
            },
          },
          required: ['text', 'items'],
        },
      },
    ];
    fake.route = () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    await openBot();
    await type('my parcel is damaged');
    await waitFor(() => expect(buttons('Cream')).toHaveLength(1));
    const confirm = () => buttons('chatbot.step.confirm')[0]!;
    const row = () => buttons('chatbot.step.cancel')[0]!.parentElement!;
    expect(confirm().disabled).toBe(true);
    expect(row().contains(confirm())).toBe(true);
    expect(row().contains(buttons('Cream')[0]!)).toBe(false);
    await press('Cream');
    expect(confirm().disabled).toBe(false);
    await press('chatbot.step.confirm');

    // Photos, optional: [camera] [attach] [Passer] [Annuler] on one row.
    await waitFor(() => expect(buttons('chatbot.step.skip')).toHaveLength(1));
    expect(buttons('chatbot.step.confirm')).toHaveLength(0);
    const inputs = row().querySelectorAll<HTMLInputElement>('input[type=file]');
    expect(inputs).toHaveLength(2);
    expect(row().contains(buttons('chatbot.step.skip')[0]!)).toBe(true);
    const photo = new File([new Uint8Array(5)], 'box.jpg', { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.change(inputs[1]!, { target: { files: [photo] } });
    });
    expect(buttons('chatbot.step.skip')).toHaveLength(0);
    expect(row().contains(confirm())).toBe(true);
    // The photo is taken back: [Passer] again.
    await press('box.jpgchatbot.picked');
    expect(buttons('chatbot.step.skip')).toHaveLength(1);
    expect(buttons('chatbot.step.confirm')).toHaveLength(0);
  });

  it('input_required: the server question becomes the next steps, answered by the same pills and [Passer]', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'orders', confidence: 0.9 });
    fake.call = (_name, body) =>
      body.arguments.order === undefined
        ? {
            resultType: 'input_required',
            inputRequests: {
              order: {
                method: 'elicitation/create',
                params: {
                  mode: 'form',
                  message: 'Which order?',
                  requestedSchema: {
                    type: 'object',
                    properties: {
                      order: { type: 'string', title: 'Order', oneOf: [{ const: 'A1', title: 'Order A1' }] },
                      note: { type: 'string', title: 'Note' },
                    },
                    required: ['order'],
                  },
                },
              },
            },
          }
        : { resultType: 'complete', structuredContent: { text: 'A1 shipped' } };
    await openBot();
    await type('my order');
    await waitFor(() => expect(logText()).toContain('Which order?'));
    await press('Order A1');
    // An optional field: [Passer].
    await waitFor(() => expect(logText()).toContain('Note'));
    await press('chatbot.step.skip');
    await waitFor(() => expect(logText()).toContain('A1 shipped'));
    expect(fake.calls.at(-1)?.body.arguments).toEqual({ order: 'A1' });
  });

  it('[Annuler] leaves the flow: no call, the welcome buttons back', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    await openBot();
    await type('my parcel is damaged');
    await waitFor(() => expect(logText()).toContain('Kind'));
    await press('chatbot.step.cancel');
    await waitFor(() => expect(buttons('Damaged')).toHaveLength(0));
    expect(useChatbotStore.getState().flow).toBeNull();
    expect(fake.calls).toEqual([]);
  });

  it("a numbered answer is rated through the `rate` capability (its seq)", async () => {
    fake.route = () => ({ outcome: 'capability', name: 'orders', confidence: 0.9 });
    fake.call = (name) =>
      name === 'rate'
        ? { resultType: 'complete', structuredContent: {} }
        : { resultType: 'complete', structuredContent: { text: 'Your order shipped' }, _meta: { seq: 7 } };
    await openBot();
    await type('where is my order');
    await waitFor(() => expect(logText()).toContain('Your order shipped'));
    const up = () => document.querySelector<HTMLButtonElement>('[role=log] button[aria-label="chatbot.rating.up"]');
    await waitFor(() => expect(up()).not.toBeNull());
    await act(async () => {
      fireEvent.click(up()!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fake.calls.at(-1)).toMatchObject({ name: 'rate', body: { arguments: { seq: 7, value: 'up' } } });
    await waitFor(() => expect(up()?.getAttribute('aria-pressed')).toBe('true'));
  });

  it('History lists past conversations through the `history` capability and opens one read-only, with its ratings', async () => {
    fake.call = (name) =>
      name === 'history'
        ? {
            resultType: 'complete',
            structuredContent: {
              conversations: [
                {
                  contextId: 'old',
                  startedAt: '2026-12-01T10:00:00.000Z',
                  lastAt: '2026-12-01T10:01:00.000Z',
                  messages: [
                    { at: '2026-12-01T10:00:00.000Z', seq: 1, text: 'Where is my parcel', reply: 'It shipped', rating: 'down' },
                  ],
                },
              ],
            },
          }
        : { resultType: 'complete', structuredContent: { rated: true } };
    await openBot();
    await act(async () => {
      fireEvent.click(document.querySelector('header button[aria-label="chatbot.history.open"]')!);
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(logText()).toContain('Where is my parcel'));
    expect(fake.calls.map((c) => c.name)).toEqual(['history']);
    const row = [...document.querySelectorAll<HTMLButtonElement>('[role=log] li button')][0]!;
    await act(async () => {
      fireEvent.click(row);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(logText()).toContain('It shipped');
    expect(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')?.disabled).toBe(true);
    // the visitor's rating shows, and changes in that past conversation's context
    const thumb = (v: string) => document.querySelector<HTMLButtonElement>(`[role=log] button[aria-label="chatbot.rating.${v}"]`);
    expect(thumb('down')?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      fireEvent.click(thumb('up')!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fake.calls.at(-1)).toMatchObject({
      name: 'rate',
      body: { contextId: 'ctx-1', arguments: { seq: 1, value: 'up', contextId: 'old' } },
    });
    await waitFor(() => expect(thumb('up')?.getAttribute('aria-pressed')).toBe('true'));
    expect(thumb('down')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('a browser capability reached by typed text is only a button: the press runs it, typing never does', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'openCart', confidence: 0.95 });
    await openBot();
    await type('open my cart');
    // the welcome's buttons stay under it (unanswered), the bot's answer offers the button
    await waitFor(() => expect(buttons('Open the cart')).toHaveLength(2));
    expect(openCartHandler).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
    await act(async () => {
      fireEvent.click(buttons('Open the cart')[1]!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(openCartHandler).toHaveBeenCalledOnce();
    expect(fake.calls).toEqual([]);
  });

  it("a menu's buttons sit under its message until pressed; the press's pencil brings them back", async () => {
    const reopen = async () => {
      act(() => useOverlayStore.getState().openChat());
      await waitFor(() => expect(logText()).toContain('Hello'));
    };
    await openBot();
    await press('Open the cart');
    expect(openCartHandler).toHaveBeenCalledOnce();
    // the chat action closed the panel (the cart takes the visitor)
    await reopen();
    // answered: the buttons hide, the press is the visitor's bubble with its pencil
    expect(buttons('Report a problem')).toHaveLength(0);
    const bubbles = [...document.querySelectorAll('[role=log] article[data-actor=user]')];
    expect(bubbles.map((b) => b.textContent)).toEqual([expect.stringContaining('Open the cart')]);
    const pencil = () =>
      document.querySelector<HTMLButtonElement>('[role=log] article[data-actor=user] button[aria-label="chatbot.changeAnswer"]');
    expect(pencil()).not.toBeNull();
    await act(async () => {
      fireEvent.click(pencil()!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(buttons('Report a problem')).toHaveLength(1);
    // the press shows as picked (its mark is spoken too)
    expect(buttons('Open the cartchatbot.picked')).toHaveLength(1);
    // pressed again: hidden again, its latest press carries the pencil
    await press('Open the cartchatbot.picked');
    expect(openCartHandler).toHaveBeenCalledTimes(2);
    await reopen();
    expect(buttons('Report a problem')).toHaveLength(0);
    expect(document.querySelectorAll('[role=log] button[aria-label="chatbot.changeAnswer"]')).toHaveLength(1);
  });

  it('ticks: the clock while sending, one tick once the server logged it (seq), two once answered', async () => {
    let routed!: (r: RouteResult) => void;
    let answered!: (r: CapabilityResult) => void;
    fake.route = () => new Promise((resolve) => (routed = resolve));
    fake.call = () => new Promise((resolve) => (answered = resolve));
    await openBot();
    await type('where is my order');
    const ticks = () => document.querySelector('[role=log] article[data-actor=user]')?.textContent ?? '';
    await waitFor(() => expect(ticks()).toContain('chatbot.ticks.pending'));
    await act(async () => {
      routed({ outcome: 'capability', name: 'orders', confidence: 0.9, _meta: { seq: 4 } });
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(ticks()).toContain('chatbot.ticks.saved'));
    await act(async () => {
      answered({ resultType: 'complete', structuredContent: { text: 'Your order shipped' }, _meta: { seq: 5 } });
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(ticks()).toContain('chatbot.ticks.answered'));
  });

  it('typed text: the visitor\'s message at once, the typing dots while the bot works, no old buttons offered or pressable', async () => {
    let routed!: (r: RouteResult) => void;
    fake.route = () => new Promise((resolve) => (routed = resolve));
    await openBot();
    await type('hello there');
    expect(useChatbotStore.getState().busy).toBe(true);
    expect(document.querySelector('[role=log] article[data-actor=user]')?.textContent).toContain('hello there');
    expect(document.querySelector('[role=log] [aria-label="chatbot.status.typing"]')).not.toBeNull();
    // no buttons pop in under the visitor's message
    expect(buttons('My orders')).toHaveLength(0);
    // the welcome's unanswered buttons stay (D5), locked
    const welcome = [...buttons('Report a problem'), ...buttons('Open the cart')];
    expect(welcome).toHaveLength(2);
    expect(welcome.every((b) => b.disabled)).toBe(true);
    await act(async () => {
      routed({ outcome: 'offtopic', text: 'Sorry?', actions: [{ name: 'orders' }], typing: true });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(useChatbotStore.getState().busy).toBe(false);
    expect(document.querySelector('[role=log] [aria-label="chatbot.status.typing"]')).toBeNull();
    // the « not understood » reply's own buttons (the server's scope), titled and pressable
    expect(buttons('My orders')).toHaveLength(1);
    expect(buttons('My orders')[0]!.disabled).toBe(false);
  });

  it('[Envoyer] is locked while its call runs; a press after a failure resends with the same key', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    let failed!: (error: unknown) => void;
    fake.call = () => new Promise((_, reject) => (failed = reject));
    await openBot();
    await type('my parcel is damaged');
    await press('Damaged');
    await press('chatbot.step.submit');
    expect(useChatbotStore.getState().busy).toBe(true);
    expect(buttons('chatbot.step.submit')[0]?.disabled).toBe(true);
    await act(async () => {
      failed(new DoNotDevError('refused', 'unknown', { details: { serverCode: 'internal' } }));
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(buttons('chatbot.step.submit')[0]?.disabled).toBe(false));
    fake.call = () => ({ resultType: 'complete', structuredContent: {}, _meta: { seq: 3 } });
    await press('chatbot.step.submit');
    await waitFor(() => expect(logText()).toContain('Received'));
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]!.key).toBe(fake.calls[0]!.key);
  });

  it("a failure is the bot's bubble with its text, never an alert", async () => {
    // no server answered (the callable provider's error without `serverCode`)
    fake.route = () => Promise.reject(new DoNotDevError('offline', 'unavailable'));
    await openBot();
    await type('hello');
    await waitFor(() =>
      expect(document.querySelectorAll('[role=log] article[data-actor=bot]')[1]?.textContent).toContain(
        'chatbot.error.network'
      )
    );
    expect(document.querySelector('[role=dialog] [role=alert]')).toBeNull();
  });

  it('while a call runs every control is off but close; the typing field stays enabled and keeps its focus', async () => {
    let answered!: (r: CapabilityResult) => void;
    fake.route = () => ({ outcome: 'capability', name: 'orders', confidence: 0.9, _meta: { seq: 1 } });
    fake.call = () =>
      fake.calls.length === 1
        ? { resultType: 'complete', structuredContent: { text: 'First' }, _meta: { seq: 2 } }
        : new Promise((resolve) => (answered = resolve));
    await openBot();
    await type('my order');
    await waitFor(() => expect(logText()).toContain('First'));
    const field = document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
    act(() => field.focus());
    await type('again');
    await waitFor(() => expect(useChatbotStore.getState().busy).toBe(true));
    // the log: the welcome's unanswered buttons, the thumbs, all off
    const log = [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')];
    expect(log.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(
      expect.arrayContaining(['Report a problem', 'chatbot.rating.up'])
    );
    expect(log.every((b) => b.disabled)).toBe(true);
    // the header: close only
    const header = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] header button')];
    expect(header.filter((b) => !b.disabled).map((b) => b.getAttribute('aria-label'))).toEqual(['chatbot.close']);
    // sending waits (no dictation here: the mic would stay as ever); the field keeps its focus
    const round = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find((b) =>
      ['chatbot.send', 'chatbot.dictation.start'].includes(b.getAttribute('aria-label') ?? '')
    );
    expect(round?.disabled).toBe(true);
    expect(field.disabled).toBe(false);
    expect(document.activeElement).toBe(field);
    await act(async () => {
      answered({ resultType: 'complete', structuredContent: { text: 'Second' }, _meta: { seq: 4 } });
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(logText()).toContain('Second'));
    expect(document.activeElement).toBe(field);
    expect(document.querySelector<HTMLButtonElement>('[role=log] button[aria-label="chatbot.rating.up"]')?.disabled).toBe(false);
  });

  it('a step shows only whole: the typing dots alone, then its question with its buttons in one paint', async () => {
    let routed!: (r: RouteResult) => void;
    fake.route = () => new Promise((resolve) => (routed = resolve));
    await openBot();
    const log = document.querySelector('[role=log]')!;
    const dots = () => log.querySelector('[aria-label="chatbot.status.typing"]');
    const frames: { question: boolean; options: boolean; cancel: boolean; dots: boolean }[] = [];
    const observer = new MutationObserver(() =>
      frames.push({
        question: logText().includes('Kind'),
        options: buttons('Damaged').length === 1,
        cancel: buttons('chatbot.step.cancel').length === 1,
        dots: dots() !== null,
      })
    );
    observer.observe(log, { childList: true, subtree: true, characterData: true });
    await type('my parcel is damaged');
    expect(dots()).not.toBeNull();
    expect(logText()).not.toContain('Kind');
    await act(async () => {
      routed({ outcome: 'capability', name: 'problem', confidence: 0.9 });
      await new Promise((r) => setTimeout(r, 20));
    });
    observer.disconnect();
    expect(dots()).toBeNull();
    expect(buttons('Damaged')).toHaveLength(1);
    // every painted state: the dots with nothing of the step, or the whole step without the dots
    for (const frame of frames) {
      const whole = frame.question && frame.options && frame.cancel && !frame.dots;
      const waiting = !frame.question && !frame.options && !frame.cancel;
      expect(whole || waiting).toBe(true);
    }
  });

  it('a step answered by typing keeps the focus in the field: never busy, never disabled', async () => {
    await openBot();
    // a press fills no message: the text step is asked
    await press('Report a problem');
    await waitFor(() => expect(logText()).toContain('What happened?'));
    const field = document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
    act(() => field.focus());
    const states: boolean[] = [];
    const stop = useChatbotStore.subscribe((state) => states.push(state.busy));
    await type('my parcel is damaged');
    stop();
    await waitFor(() => expect(logText()).toContain('Kind'));
    expect(states.includes(true)).toBe(false);
    expect(field.disabled).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it('a completed send is closed: no [Envoyer] and no pencil, its result and « Anything else? » in one bubble, no buttons under it', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    fake.call = () => ({ resultType: 'complete', structuredContent: { text: 'Ref KB-42' }, _meta: { seq: 3 } });
    await openBot();
    await type('my parcel is damaged');
    await press('Damaged');
    await press('chatbot.step.submit');
    await waitFor(() => expect(logText()).toContain('chatbot.followUp'));
    expect(buttons('chatbot.step.submit')).toHaveLength(0);
    expect(buttons('chatbot.step.cancel')).toHaveLength(0);
    expect(document.querySelectorAll('[role=log] button[aria-label="chatbot.changeAnswer"]')).toHaveLength(0);
    const answer = [...document.querySelectorAll('[role=log] article[data-actor=bot]')].at(-1)!;
    // one message, one bubble (one time line), rated
    expect(answer.querySelectorAll('time')).toHaveLength(1);
    expect(answer.textContent).toContain('Received');
    expect(answer.textContent).toContain('Ref KB-42');
    expect(answer.textContent).toContain('chatbot.followUp');
    expect(answer.querySelector('button[aria-label="chatbot.rating.up"]')).not.toBeNull();
    expect(buttons('My orders')).toHaveLength(0);
  });

  it('a pencil edits a typed answer in place: Escape cancels (the window stays), Enter saves it as the step\'s answer', async () => {
    fake.route = () => ({ outcome: 'capability', name: 'problem', confidence: 0.9 });
    await openBot();
    await type('my parcel is damaged');
    await press('Damaged');
    await waitFor(() => expect(logText()).toContain('chatbot.step.summary'));
    const pencil = () =>
      document.querySelector<HTMLButtonElement>('[role=log] button[aria-label="chatbot.changeAnswer"]');
    const editor = () => document.querySelector<HTMLTextAreaElement>('[role=log] textarea');
    act(() => {
      fireEvent.click(pencil()!);
    });
    expect(editor()?.value).toBe('my parcel is damaged');
    expect(document.activeElement).toBe(editor());
    act(() => {
      fireEvent.keyDown(editor()!, { key: 'Escape' });
    });
    expect(editor()).toBeNull();
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    expect(useChatbotStore.getState().flow).toMatchObject({ at: 'summary', arguments: { text: 'my parcel is damaged' } });
    act(() => {
      fireEvent.click(pencil()!);
    });
    await act(async () => {
      editor()!.value = 'two items missing';
      fireEvent.keyDown(editor()!, { key: 'Enter' });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(editor()).toBeNull();
    expect(logText()).toContain('What happened?: two items missing');
    expect(useChatbotStore.getState().flow).toMatchObject({ at: 'summary', key: null, arguments: { text: 'two items missing' } });
    expect(fake.calls).toEqual([]);
  });

  it("the typing limit notice: typing closed by the conversation's message cap; the field's own cap shows none", async () => {
    fake.route = (text) =>
      text === 'last'
        ? { outcome: 'offtopic', text: 'Off topic', actions: [], typing: false, limit: 'session-cap-reached', _meta: { seq: 2 } }
        : { outcome: 'offtopic', text: 'Off topic', actions: [], typing: true, _meta: { seq: 1 } };
    await openBot();
    const field = document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
    const notice = () => document.querySelector('[role=dialog]')?.textContent?.includes('chatbot.typingLimit');
    await waitFor(() => expect(field.disabled).toBe(false));
    // the field's cap is its maxLength, nothing more
    expect(field.maxLength).toBe(300);
    act(() => {
      fireEvent.input(field, { target: { value: 'x'.repeat(300) } });
    });
    expect(notice()).toBe(false);
    act(() => {
      fireEvent.input(field, { target: { value: '' } });
    });
    await type('first');
    expect(notice()).toBe(false);
    await type('last');
    await waitFor(() => expect(notice()).toBe(true));
    expect(field.disabled).toBe(true);
    expect(useChatbotStore.getState().limitReached).toBe(true);
  });

  it("a message's links are anchors inside its text bubble", async () => {
    fake.route = () => ({ outcome: 'capability', name: 'orders', confidence: 0.9 });
    fake.call = () => ({
      resultType: 'complete',
      structuredContent: { text: 'Track it here:', links: [{ title: 'Tracking', url: 'https://example.com/t' }] },
      _meta: { seq: 2 },
    });
    await openBot();
    await type('where is my order');
    await waitFor(() => expect(logText()).toContain('Tracking'));
    const answer = [...document.querySelectorAll('[role=log] article[data-actor=bot]')].at(-1)!;
    const anchor = answer.querySelector<HTMLAnchorElement>('a[href="https://example.com/t"]')!;
    expect(anchor.textContent).toBe('Tracking');
    // one bubble: the anchor shares it with the text, never "title\nurl" text
    expect(anchor.parentElement?.closest('div')?.textContent).toContain('Track it here:');
    expect(answer.textContent).not.toContain('https://example.com/t');
  });

  it("a search group is a card of kind `group` from the host's renderers, shown before the items", async () => {
    registerChatbotHost(() => ({
      cards: {
        product: ({ item }) => <span data-card="product">{String(item.name)}</span>,
        group: ({ item }) => <span data-card="group">{String(item.brand)}</span>,
      },
      widget: { defaultOpen: true },
    }));
    fake.route = () => ({ outcome: 'capability', name: 'orders', confidence: 0.9 });
    fake.call = () => ({
      resultType: 'complete',
      structuredContent: {
        cards: { kind: 'product', items: [{ name: 'Serum' }, { name: 'Cream' }] },
        group: { id: 'b1', label: 'Brand', card: { brand: 'Dr. Misimou' } },
      },
      _meta: { seq: 2 },
    });
    await openBot();
    await type('something for dry skin');
    await waitFor(() => expect(document.querySelectorAll('[data-card]')).toHaveLength(3));
    expect([...document.querySelectorAll('[data-card]')].map((c) => `${c.getAttribute('data-card')}:${c.textContent}`)).toEqual([
      'group:Dr. Misimou',
      'product:Serum',
      'product:Cream',
    ]);
  });
});
