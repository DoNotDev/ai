// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.test.tsx
// The app's bot from its config: nothing without `ai.chatbot`; the release read through CRUD
// (the visitor's role and tier: guest + free without @donotdev/auth), the registered host checked
// against the release's contract (fail loud: the real cause logged once, no bot, status error),
// turns saved through the CRUD writes, and the SSOT hook `useChatbot` (headless).

import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppConfigContext,
  DoNotDevError,
  ERROR_CODES,
  useOverlayStore,
} from '@donotdev/core';
import type {
  AIChatbotConfig,
  AppConfig,
  ChatbotAPI,
  ChatRelease,
} from '@donotdev/core';

const mem = vi.hoisted(() => ({
  items: [] as unknown[],
  error: null as Error | null,
  queries: [] as unknown[],
  /** A disabled query returns no row and is not loading (its CRUD key moved with the session). */
  emptyWhenDisabled: false,
  append: vi.fn(async (_batch: readonly unknown[]) => {}),
  handleError: vi.fn(),
}));

// A public app: no @donotdev/auth (the bundler's empty module) → guest on the free tier.
vi.mock('@donotdev/auth', () => ({ useAuth: undefined }));
vi.mock('@donotdev/crud', () => ({
  useCrudList: (_entity: unknown, options: { queryOptions: unknown; enabled?: boolean }) => {
    mem.queries.push(options.queryOptions);
    if (mem.emptyWhenDisabled && options.enabled === false) {
      return { items: [], loading: false, error: null };
    }
    return { items: mem.items, loading: false, error: mem.error };
  },
  getCrudService: () => {
    throw new Error('no CRUD service in this test');
  },
}));
vi.mock('../../storage', async (original) => ({
  ...(await original<typeof import('../../storage')>()),
  appendChatTurns: mem.append,
}));
vi.mock('@donotdev/core', async (original) => ({
  ...(await original<typeof import('@donotdev/core')>()),
  handleError: mem.handleError,
}));

import { registerChatbotHost, registerChatbotLauncher } from '../../host';
import { useChatbot, useChatbotStore } from '../../useChatbot';
// The bot's chunk, loaded by the mount on intent: imported first so its first load is not timed.
import '../ChatBot';
import { ChatBotMount } from '../../ChatBotMount';

const release: ChatRelease = {
  tenantId: 'probe',
  version: 2,
  role: 'guest',
  tier: 'free',
  language: 'en',
  namespace: 'probeBot',
  tree: {
    version: 1,
    roots: [{ node: 'hi' }],
    nodes: {
      hi: { kind: 'message', text: { key: 'hi' }, next: 'menu' },
      menu: {
        kind: 'menu',
        choices: [{ id: 'cart', label: { key: 'cart' }, next: 'open' }],
      },
      open: { kind: 'action', action: 'openCart' },
    },
  },
  messages: { hi: 'Hello', cart: 'Cart' },
  contract: {
    facts: [{ name: 'proStatus', type: 'string' }],
    params: [],
    actions: [{ name: 'openCart' }],
    lookups: [],
    cards: [],
  },
};

/** A stored row as the CRUD list returns it. */
const row = { id: 'r1', status: 'available', ...release };

const LAUNCHER = '[aria-label="l"]';
const implementingHost = () => ({
  ready: true,
  facts: { proStatus: 'none' },
  actions: { openCart: () => {} },
});

function withBot(children: ReactNode, chatbot?: AIChatbotConfig) {
  const config: AppConfig = chatbot ? { ai: { chatbot } } : {};
  return <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>;
}

/** Reads one API key into `seen` on every render. */
function Probe<K extends keyof ChatbotAPI>({
  name,
  seen,
}: {
  name: K;
  seen: { value?: ChatbotAPI[K] };
}) {
  seen.value = useChatbot(name);
  return null;
}

const settle = (ms = 50) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

beforeEach(() => {
  // The launcher is in the page; the bot's chunk loads at once here (no tap in these tests).
  registerChatbotLauncher({ label: { key: 'l' }, avatar: () => null, preloadAfterMs: 0 });
  mem.items = [row];
  mem.error = null;
  mem.queries = [];
  mem.emptyWhenDisabled = false;
  mem.append.mockClear();
  mem.handleError.mockClear();
});

afterEach(() => {
  act(() => useOverlayStore.getState().closeAll());
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('ChatBot (the app bot from its config)', () => {
  it('renders nothing and reads nothing without ai.chatbot, or with ui none', async () => {
    registerChatbotHost(implementingHost);
    const status: { value?: ChatbotAPI['status'] } = {};
    const view = render(
      withBot(
        <>
          <ChatBotMount />
          <Probe name="status" seen={status} />
        </>
      )
    );
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(mem.queries).toEqual([]);
    expect(status.value).toBe('degraded');
    view.rerender(withBot(<ChatBotMount />, { bot: 'probe', ui: 'none' }));
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(mem.queries).toEqual([]);
    view.unmount();
  });

  it('reads the release of a guest on the free tier (no auth) and renders the launcher', async () => {
    registerChatbotHost(implementingHost);
    const status: { value?: ChatbotAPI['status'] } = {};
    const view = render(
      withBot(
        <>
          <ChatBotMount />
          <Probe name="status" seen={status} />
        </>,
        { bot: 'probe', contract: release.contract }
      )
    );
    await settle();
    expect(document.querySelector(LAUNCHER)).not.toBeNull();
    expect(status.value).toBe('ready');
    expect(mem.queries[0]).toEqual({
      where: [
        { field: 'tenantId', operator: '==', value: 'probe' },
        { field: 'language', operator: '==', value: expect.any(String) },
        { field: 'role', operator: '==', value: 'guest' },
        { field: 'tier', operator: '==', value: 'free' },
      ],
      orderBy: [{ field: 'version', direction: 'desc' }],
      limit: 1,
    });
    expect(mem.handleError).not.toHaveBeenCalled();
    view.unmount();
  });

  it('keeps the release it read once its query is disabled, even when that query comes back empty (regression 2026-12-03)', async () => {
    registerChatbotHost(implementingHost);
    mem.emptyWhenDisabled = true;
    const status: { value?: ChatbotAPI['status'] } = {};
    const view = render(
      withBot(
        <>
          <ChatBotMount />
          <Probe name="status" seen={status} />
        </>,
        { bot: 'probe', contract: release.contract }
      )
    );
    await settle();
    await settle();
    expect(document.querySelector(LAUNCHER)).not.toBeNull();
    expect(status.value).toBe('ready');
    expect(mem.handleError).not.toHaveBeenCalled();
    view.unmount();
  });

  it('a host missing a contract name (or none registered): no bot, the cause logged once, status error', async () => {
    registerChatbotHost(() => ({ ready: true }));
    const status: { value?: ChatbotAPI['status'] } = {};
    const view = render(
      withBot(
        <>
          <ChatBotMount />
          <Probe name="status" seen={status} />
        </>,
        { bot: 'probe' }
      )
    );
    await settle();
    view.rerender(
      withBot(
        <>
          <ChatBotMount />
          <Probe name="status" seen={status} />
        </>,
        { bot: 'probe' }
      )
    );
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(mem.handleError).toHaveBeenCalledTimes(1);
    expect(String(mem.handleError.mock.calls[0]?.[0])).toMatch(
      /facts: proStatus, actions: openCart/
    );
    expect(status.value).toBe('error');
    view.unmount();
  });

  it('waits while the host is not ready (the launcher at rest, the bot not running, nothing logged)', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), ready: false }));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    expect(document.querySelector(LAUNCHER)).not.toBeNull();
    expect(useChatbotStore.getState().engine).toBeNull();
    expect(mem.handleError).not.toHaveBeenCalled();
    view.unmount();
  });

  it('no release, or a failed read: no bot, the real cause logged once', async () => {
    registerChatbotHost(implementingHost);
    mem.items = [];
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(String(mem.handleError.mock.calls[0]?.[0])).toMatch(/no published release/);
    view.unmount();

    mem.handleError.mockClear();
    // The CRUD layer's error keeps the backend's message in details.originalMessage.
    mem.error = new DoNotDevError('Request failed.', ERROR_CODES.PERMISSION_DENIED, {
      details: { originalMessage: 'permission denied for table chatbot_releases' },
    });
    const failed = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    failed.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    expect(mem.handleError).toHaveBeenCalledTimes(1);
    const logged = mem.handleError.mock.calls[0]?.[0] as DoNotDevError;
    expect(logged).toBe(mem.error);
    expect(logged.details?.originalMessage).toBe(
      'permission denied for table chatbot_releases'
    );
    failed.unmount();
  });

  it('saves the turns through the CRUD writes, with version, role, tier, page, language, entry and device', async () => {
    registerChatbotHost(() => ({
      ...implementingHost(),
      widget: { defaultOpen: true },
    }));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle(300);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    const rows = mem.append.mock.calls.flatMap((call) => [...call[0]]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({
      tenantId: 'probe',
      treeVersion: 2,
      seq: 1,
      page: window.location.pathname,
      role: 'guest',
      tier: 'free',
      entry: 'link',
      device: 'desktop',
    });
    view.unmount();
  });

  it('a failed turn save is logged once per attempt with its code and the database message, never toasted', async () => {
    registerChatbotHost(() => ({
      ...implementingHost(),
      widget: { defaultOpen: true },
    }));
    mem.append.mockRejectedValue(
      new DoNotDevError('Request failed.', ERROR_CODES.PERMISSION_DENIED, {
        details: { originalMessage: 'new row violates row-level security policy for table "chatbot_turns"' },
      })
    );
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle(300);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    const logged = mem.handleError.mock.calls.map((call) => call[0] as DoNotDevError);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged[0]?.message).toBe('Chatbot "probe": saving the conversation failed');
    expect(logged[0]?.code).toBe(ERROR_CODES.PERMISSION_DENIED);
    expect(logged[0]?.details?.originalMessage).toMatch(/row-level security/);
    expect(mem.handleError.mock.calls[0]?.[1]).toMatchObject({ showNotification: false });
    mem.append.mockReset();
    mem.append.mockImplementation(async () => {});
    view.unmount();
  });

  it('headless: renders nothing, useChatbot drives the conversation', async () => {
    registerChatbotHost(implementingHost);
    const available: { value?: ChatbotAPI['isAvailable'] } = {};
    const choices: { value?: ChatbotAPI['choices'] } = {};
    const start: { value?: ChatbotAPI['start'] } = {};
    const choose: { value?: ChatbotAPI['choose'] } = {};
    const view = render(
      withBot(
        <>
          <ChatBotMount />
          <Probe name="isAvailable" seen={available} />
          <Probe name="choices" seen={choices} />
          <Probe name="start" seen={start} />
          <Probe name="choose" seen={choose} />
        </>,
        { bot: 'probe', ui: 'headless' }
      )
    );
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(available.value).toBe(true);
    expect(choices.value).toEqual([]);
    await act(async () => {
      await start.value?.();
    });
    expect(choices.value?.map((c) => c.id)).toEqual(['cart']);
    await act(async () => {
      await choose.value?.('cart');
    });
    expect(useChatbotStore.getState().conversation?.messages.length).toBeGreaterThan(1);
    view.unmount();
    expect(useChatbotStore.getState().engine).toBeNull();
    expect(useChatbotStore.getState().runtime).toBe('none');
  });
});
