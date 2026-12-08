// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.test.tsx
// The app's bot from its config: nothing without `ai.chatbot`; the release read through CRUD
// (the visitor's audiences: only `public` without @donotdev/auth), the registered host checked
// against the release's contract (fail loud: the real cause logged once, no bot, status error),
// turns saved through the CRUD writes, the conversation owned by the bot's store (never per
// mount: a remount reopens nothing; a guest's in the browser, every tab, cleared after 30 idle
// minutes; a signed-in visitor's from the server, read once; the sign-in transition in order; a
// sign-out; a conflict or another tab's turn reloads), the shared turn stash, and the SSOT hook
// `useChatbot` (headless).

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext, DoNotDevError, ERROR_CODES, useOverlayStore } from '@donotdev/core';
import type {
  AIChatbotConfig,
  AppConfig,
  ChatbotAPI,
  ChatConversationSummary,
  ChatRelease,
  ChatTurnRow,
} from '@donotdev/core';

import type { ChatHistoryTurn } from '../../history';

const mem = vi.hoisted(() => ({
  items: [] as unknown[],
  error: null as Error | null,
  queries: [] as unknown[],
  /** A disabled query returns no row and is not loading (its CRUD key moved with the session). */
  emptyWhenDisabled: false,
  append: vi.fn(async (_batch: readonly unknown[], _userId: string | null) => {}),
  handleError: vi.fn(),
  /** The visitor (`useChatbotVisitor`): a guest unless a test signs in. */
  visitor: { passes: () => false, userId: null as string | null, ready: true },
  conversations: vi.fn(async (..._args: unknown[]): Promise<ChatConversationSummary[]> => []),
  conversation: vi.fn(async (..._args: unknown[]): Promise<ChatHistoryTurn[]> => []),
  claim: vi.fn(async (_conversationId: string) => ({ claimed: true })),
}));

// A public app: no @donotdev/auth (the bundler's empty module) → the visitor is `public`.
vi.mock('@donotdev/auth', () => ({ useAuth: undefined }));
vi.mock('@donotdev/crud', () => ({
  useCrudList: (
    _entity: unknown,
    options: { queryOptions: { where?: { field: string; value: unknown }[] }; enabled?: boolean }
  ) => {
    mem.queries.push(options.queryOptions);
    if (mem.emptyWhenDisabled && options.enabled === false) {
      return { items: [], loading: false, error: null };
    }
    // Row-level security: only the audiences the visitor reaches.
    const audiences = options.queryOptions.where?.find((clause) => clause.field === 'audience')
      ?.value as string[] | undefined;
    const items = audiences
      ? mem.items.filter((item) => audiences.includes((item as { audience: string }).audience))
      : mem.items;
    return { items, loading: false, error: mem.error };
  },
  getCrudService: () => {
    throw new Error('no CRUD service in this test');
  },
}));
vi.mock('../../storage', async (original) => ({
  ...(await original<typeof import('../../storage')>()),
  appendChatTurns: mem.append,
  readChatConversations: mem.conversations,
  readChatConversation: mem.conversation,
}));
vi.mock('../../claim', () => ({ callChatClaim: mem.claim }));
vi.mock('../visitor', () => ({ useChatbotVisitor: () => mem.visitor }));
vi.mock('@donotdev/core', async (original) => ({
  ...(await original<typeof import('@donotdev/core')>()),
  handleError: mem.handleError,
}));

import { createChatEngine } from '../../engine';
import { renderChatOutputs, storedChatOutputs } from '../../history';
import { registerChatbotHost, registerChatbotLauncher } from '../../host';
import {
  CHAT_GUEST_IDLE_MS,
  CHATBOT_STORAGE_KEY,
  CHATBOT_STORAGE_VERSION,
  useChatbot,
  useChatbotStore,
} from '../../useChatbot';
import { loadNewPage, resetChatbotStore } from './resetChatbotStore';
// The bot's chunk, loaded by the mount on intent: imported first so its first load is not timed.
import '../ChatBot';
import { ChatBotMount } from '../../ChatBotMount';

const release: ChatRelease = {
  tenantId: 'probe',
  version: 2,
  audience: 'public',
  language: 'en',
  namespace: 'probeBot',
  tree: {
    version: 1,
    welcome: { public: 'hi' },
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

/** Another version (a tenant is registered once per version): a menu whose reply keeps the window open. */
const menuRow = {
  ...row,
  version: 3,
  tree: {
    version: 1,
    welcome: { public: 'menu' },
    nodes: {
      menu: {
        kind: 'menu',
        text: { key: 'hi' },
        choices: [{ id: 'a', label: { key: 'cart' }, next: 'bye' }],
      },
      bye: { kind: 'message', text: { key: 'hi' } },
    },
  },
};

/** Stored turns of `menuRow`'s tree: the menu, the pick, the answer. */
const storedTurns = (conversationId: string): ChatHistoryTurn[] => {
  const at = new Date(Date.now() - 60_000).toISOString();
  return [
    {
      conversationId,
      seq: 1,
      at,
      actor: 'bot',
      nodeId: 'menu',
      outputs: [
        { type: 'text', text: { key: 'hi' } },
        { type: 'choices', nodeId: 'menu', choices: [{ id: 'a', label: { key: 'cart' } }] },
      ],
    },
    {
      conversationId,
      seq: 2,
      at,
      actor: 'user',
      nodeId: 'menu',
      input: { choiceId: 'a' },
      outputs: [{ type: 'text', text: { key: 'cart' } }],
    },
    {
      conversationId,
      seq: 3,
      at,
      actor: 'bot',
      nodeId: 'bye',
      outputs: [{ type: 'text', text: { key: 'hi' } }],
    },
  ];
};

/** A summary of the visitor's conversation `conversationId`, last served to `audience`. */
const summary = (
  conversationId: string,
  audience: ChatConversationSummary['audience'] = 'public'
): ChatConversationSummary => ({
  conversationId,
  startedAt: '2026-12-07T09:00:00.000Z',
  lastAt: '2026-12-07T09:01:00.000Z',
  audience,
  opening: { type: 'text', text: { key: 'cart' } },
});

const conversationId = () => useChatbotStore.getState().conversation?.conversationId;
/** The guest's copy in the store, and as `localStorage` holds it (every tab reads it). */
const guestCopy = () => useChatbotStore.getState().guest.probe;
const storedGuest = () => {
  const raw = window.localStorage.getItem(CHATBOT_STORAGE_KEY);
  return raw === null
    ? undefined
    : (
        JSON.parse(raw) as {
          state: { guest: Record<string, { snapshot: { conversationId: string } }> };
        }
      ).state.guest.probe;
};
const sentTurns = () => mem.append.mock.calls.flatMap((call) => [...call[0]] as ChatTurnRow[]);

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
  mem.visitor = { passes: () => false, userId: null, ready: true };
  mem.conversations.mockReset();
  mem.conversations.mockImplementation(async () => []);
  mem.conversation.mockReset();
  mem.conversation.mockImplementation(async () => []);
  mem.claim.mockReset();
  mem.claim.mockImplementation(async () => ({ claimed: true }));
});

afterEach(async () => {
  act(() => useOverlayStore.getState().closeAll());
  // The bot's state is the store's, not the mount's: each test starts from an empty store (and
  // no bot left mounted by a failed test).
  cleanup();
  await act(() => resetChatbotStore());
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

  it('reads the `public` release (no auth) and renders the launcher', async () => {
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
        { field: 'audience', operator: 'in', value: ['public'] },
      ],
      orderBy: [{ field: 'version', direction: 'desc' }],
      limit: 4,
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
    expect(logged.details?.originalMessage).toBe('permission denied for table chatbot_releases');
    failed.unmount();
  });

  it('saves the turns through the CRUD writes, with version, audience, page, language, entry and device', async () => {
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
      audience: 'public',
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
        details: {
          originalMessage: 'new row violates row-level security policy for table "chatbot_turns"',
        },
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

  it('« New conversation » saves the queued turns first (kept), then a new conversation starts', async () => {
    registerChatbotHost(() => ({
      ...implementingHost(),
      widget: { defaultOpen: true },
    }));
    mem.items = [menuRow];
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    const reply = () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].find(
        (b) => b.textContent === 'Cart'
      );
    await waitFor(() => expect(reply()).toBeDefined(), { timeout: 5000 });
    await act(async () => {
      fireEvent.click(reply()!);
      await new Promise((r) => setTimeout(r, 100));
    });
    const picked = () => sentTurns().some((turn) => turn.input?.choiceId === 'a');
    // Within the queue's quiet time (2 s): the pick is not sent yet.
    expect(picked()).toBe(false);
    const before = conversationId();
    const newButton = document.querySelector<HTMLButtonElement>(
      'header button[aria-label="chatbot.newConversation"]'
    )!;
    await act(async () => {
      fireEvent.click(newButton);
      await new Promise((r) => setTimeout(r, 100));
    });
    // Flushed at once, before the restart: the earlier conversation's turns are kept.
    expect(picked()).toBe(true);
    expect(sentTurns().every((turn) => turn.conversationId === before)).toBe(true);
    expect(conversationId()).not.toBe(before);
    expect(sentTurns().some((turn) => 'newConversation' in (turn.input ?? {}))).toBe(false);
    view.unmount();
  });

  it('a guest: the conversation lives in the browser (a page load restores it), New replaces it; no History, no server read', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const first = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    const reply = () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].find(
        (b) => b.textContent === 'Cart'
      );
    await waitFor(() => expect(reply()).toBeDefined(), { timeout: 5000 });
    await act(async () => {
      fireEvent.click(reply()!);
      await new Promise((r) => setTimeout(r, 100));
    });
    const kept = conversationId()!;
    expect(storedGuest()?.snapshot).toMatchObject({ conversationId: kept });
    expect(document.querySelector('header button[aria-label="chatbot.history.open"]')).toBeNull();
    first.unmount();
    act(() => useOverlayStore.getState().closeAll());

    // A page load in the same browser: the same conversation, not restarted.
    await act(() => loadNewPage());
    const second = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe(kept), { timeout: 5000 });
    expect(useChatbotStore.getState().conversation?.messages.some((m) => m.choiceId === 'a')).toBe(
      true
    );
    const newButton = () =>
      document.querySelector<HTMLButtonElement>(
        'header button[aria-label="chatbot.newConversation"]'
      );
    await waitFor(() => expect(newButton()?.disabled).toBe(false), { timeout: 5000 });
    await act(async () => {
      fireEvent.click(newButton()!);
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(conversationId()).not.toBe(kept);
    expect(storedGuest()?.snapshot).toMatchObject({ conversationId: conversationId() });
    expect(mem.conversations).not.toHaveBeenCalled();
    expect(mem.conversation).not.toHaveBeenCalled();
    second.unmount();
  });

  it('signed in: the queued turns are saved, then the latest conversation continues from its turns; History shows', async () => {
    registerChatbotHost(implementingHost);
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    mem.conversations.mockImplementation(async () => [summary('c-old')]);
    mem.conversation.mockImplementation(async () => storedTurns('c-old'));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe('c-old'), { timeout: 5000 });
    expect(mem.conversations).toHaveBeenCalledWith('probe', 'u1');
    expect(mem.conversation).toHaveBeenCalledWith('probe', 'u1', 'c-old');
    const state = useChatbotStore.getState().conversation!;
    expect(state.status).toBe('waiting');
    expect(state.messages.map((m) => m.id)).toEqual([
      'turn:c-old:1',
      'turn:c-old:2',
      'turn:c-old:3',
    ]);
    // Nothing of the conversation kept in the browser.
    expect(guestCopy()).toBeUndefined();
    act(() => useOverlayStore.getState().openChat());
    await waitFor(() =>
      expect(
        document.querySelector('header button[aria-label="chatbot.history.open"]')
      ).not.toBeNull()
    );
    view.unmount();
  });

  it('signed in: the latest conversation served to another audience continues, with this release’s welcome below it (rule 2, owner 2026-12-08)', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    mem.conversations.mockImplementation(async () => [summary('c-pro', 'pro')]);
    mem.conversation.mockImplementation(async () => storedTurns('c-pro'));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(
      () => expect(useChatbotStore.getState().conversation?.messages.length).toBeGreaterThan(3),
      { timeout: 5000 }
    );
    const state = useChatbotStore.getState().conversation!;
    expect(state.conversationId).toBe('c-pro');
    expect(state.messages.slice(0, 3).map((m) => m.id)).toEqual([
      'turn:c-pro:1',
      'turn:c-pro:2',
      'turn:c-pro:3',
    ]);
    expect(state.messages[3]).toMatchObject({ actor: 'bot', nodeId: 'menu' });
    view.unmount();
  });

  it('History shows a past conversation verbatim, as the visitor saw it, after the tree changed', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    // The past conversation's turns as stored then: the texts it showed, not today's ("Hello", "Cart").
    const then = { hi: 'Hello from before', cart: 'Old cart' } as const;
    const verbatim = (turns: ChatHistoryTurn[]): ChatHistoryTurn[] =>
      turns.map((turn) => ({
        ...turn,
        outputs: storedChatOutputs(
          renderChatOutputs(turn.outputs ?? [], (text) => then[text.key as keyof typeof then])
        ),
      }));
    mem.conversations.mockImplementation(async () => [
      summary('c-now'),
      { ...summary('c-past'), opening: { type: 'text', text: { key: 'cart', rendered: 'Old cart' } } },
    ]);
    mem.conversation.mockImplementation(async (...args) =>
      args[2] === 'c-past' ? verbatim(storedTurns('c-past')) : storedTurns('c-now')
    );
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe('c-now'), { timeout: 5000 });
    const log = () => document.querySelector('[role=log]')!;
    const historyButton = () =>
      document.querySelector<HTMLButtonElement>('header button[aria-label="chatbot.history.open"]');
    await waitFor(() => expect(historyButton()).not.toBeNull());
    await act(async () => {
      fireEvent.click(historyButton()!);
      await new Promise((r) => setTimeout(r, 20));
    });
    const rows = [...log().querySelectorAll<HTMLButtonElement>('li button')];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Old cart');
    await act(async () => {
      fireEvent.click(rows[0]!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(mem.conversation).toHaveBeenCalledWith('probe', 'u1', 'c-past');
    expect(log().textContent).toContain('Hello from before');
    expect(log().textContent).toContain('Old cart');
    // Not today's wording ("Hello", "Cart").
    expect(log().textContent).not.toContain('Cart');
    view.unmount();
  });

  it('sign-in mid-chat: the tab conversation is claimed and continues; sign-out starts a new guest one', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    const reply = () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].find(
        (b) => b.textContent === 'Cart'
      );
    await waitFor(() => expect(reply()).toBeDefined(), { timeout: 5000 });
    await act(async () => {
      fireEvent.click(reply()!);
      await new Promise((r) => setTimeout(r, 100));
    });
    const guest = conversationId()!;
    const order: string[] = [];
    mem.append.mockImplementation(async () => void order.push('saved'));
    mem.claim.mockImplementation(async (id) => {
      order.push(`claim ${id}`);
      return { claimed: true };
    });
    // The server lists the claimed conversation as the account's latest.
    mem.conversations.mockImplementation(async () => [summary(guest)]);
    mem.conversation.mockImplementation(async (...args) => {
      order.push(`read ${String(args[2])}`);
      return storedTurns(guest);
    });

    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    view.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(mem.claim).toHaveBeenCalled(), { timeout: 5000 });
    await waitFor(() =>
      expect(useChatbotStore.getState().conversation?.messages[0]?.id).toBe(`turn:${guest}:1`)
    );
    expect(order).toEqual(['saved', `claim ${guest}`, `read ${guest}`]);
    expect(conversationId()).toBe(guest);
    expect(guestCopy()).toBeUndefined();
    expect(storedGuest()).toBeUndefined();
    // Same audience (public): no welcome below it.
    expect(useChatbotStore.getState().conversation?.messages).toHaveLength(3);

    mem.visitor = { passes: () => false, userId: null, ready: true };
    view.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).not.toBe(guest), { timeout: 5000 });
    expect(mem.claim).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  // Owner 2026-12-08: a refused or failed claim is any sign-in without a guest chat: the
  // account's latest conversation continues (none: a new one). One rule, no exception.
  it.each([
    ['refused', 'c-old'],
    ['failed', null],
  ] as const)(
    'sign-in: a %s claim is logged and the account’s latest conversation continues (%s)',
    async (outcome, latest) => {
      registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
      mem.items = [menuRow];
      const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
      await waitFor(() => expect(useChatbotStore.getState().conversation?.status).toBe('waiting'), {
        timeout: 5000,
      });
      const guest = conversationId()!;
      mem.claim.mockImplementation(async () => {
        if (outcome === 'failed') throw new Error('network down');
        return { claimed: false };
      });
      if (latest) {
        mem.conversations.mockImplementation(async () => [summary(latest)]);
        mem.conversation.mockImplementation(async () => storedTurns(latest));
      }
      mem.visitor = { passes: () => false, userId: 'u1', ready: true };
      view.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
      await waitFor(() => expect(mem.claim).toHaveBeenCalledWith(guest), { timeout: 5000 });
      await waitFor(() => expect(conversationId()).not.toBe(guest));
      await waitFor(() => expect(useChatbotStore.getState().conversation?.status).toBe('waiting'));
      if (latest) expect(conversationId()).toBe(latest);
      else expect(mem.conversation).not.toHaveBeenCalled();
      expect(useChatbotStore.getState().guest.probe).toBeUndefined();
      expect(mem.handleError).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('not kept at sign-in') }),
        expect.anything()
      );
      view.unmount();
    }
  );

  it('a turn number another device wrote first (conflict): logged, the conversation opens again from the server', async () => {
    registerChatbotHost(implementingHost);
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    mem.conversations.mockImplementation(async () => [summary('c-old')]);
    mem.conversation.mockImplementation(async () => storedTurns('c-old'));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe('c-old'), { timeout: 5000 });
    expect(mem.conversations).toHaveBeenCalledTimes(1);
    mem.append.mockImplementation(async (_batch, userId) => {
      expect(userId).toBe('u1');
      throw new DoNotDevError('another device', ERROR_CODES.CONFLICT);
    });
    // The other device's turn 4 is stored: this one's next turn (4) conflicts.
    mem.conversation.mockImplementation(async () => [
      ...storedTurns('c-old'),
      {
        conversationId: 'c-old',
        seq: 4,
        at: new Date().toISOString(),
        actor: 'user',
        nodeId: 'menu',
        input: { choiceId: 'a' },
        outputs: [],
      },
    ]);
    await act(async () => {
      await useChatbotStore.getState().engine!.choose('a', 'menu');
      await useChatbotStore.getState().engine!.restart();
    });
    // Each conflicting batch (the pick, then the restart's welcome) opens the conversation again.
    await waitFor(() => expect(mem.conversations.mock.calls.length).toBeGreaterThanOrEqual(2), {
      timeout: 5000,
    });
    await waitFor(() =>
      expect(useChatbotStore.getState().conversation?.messages.at(-1)?.id).toBe('turn:c-old:4')
    );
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
    const engine = useChatbotStore.getState().engine;
    view.unmount();
    // Unmounting changes nothing: the store keeps the engine and its conversation.
    expect(useChatbotStore.getState().engine).toBe(engine);
    expect(useChatbotStore.getState().runtime).toBe('none');
  });
});

/** A reply of the transcript by its label. */
const reply = (label = 'Cart') =>
  [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].find(
    (b) => b.textContent === label
  );

/** Picks the menu's reply (`a`, labelled « Cart ») once the menu shows. */
const pick = async () => {
  await waitFor(() => expect(reply()).toBeDefined(), { timeout: 5000 });
  await act(async () => {
    fireEvent.click(reply()!);
    await new Promise((r) => setTimeout(r, 100));
  });
};

/** A settled conversation of `menuRow`'s tree (the menu, a pick, the answer), as another tab would hold it. */
async function otherTabSnapshot() {
  const tenant = useChatbotStore.getState().tenant!;
  const other = createChatEngine({ tenant, facts: {}, channel: 'web' });
  await other.start();
  await other.choose('a', 'menu');
  return other.snapshot()!;
}

/** Another tab wrote the store's persisted part: `localStorage`, then the storage event it fires here. */
const otherTabWrites = (state: Record<string, unknown>) =>
  act(() => {
    window.localStorage.setItem(
      CHATBOT_STORAGE_KEY,
      JSON.stringify({
        state: { guest: {}, stash: {}, notice: {}, ...state },
        version: CHATBOT_STORAGE_VERSION,
      })
    );
    window.dispatchEvent(new StorageEvent('storage', { key: CHATBOT_STORAGE_KEY }));
  });

describe('the bot store owns the conversation (decision 2026-12-08-chatbot-store)', () => {
  it('S1: a remount (unmount, then a new mount) reopens nothing and shows the same conversation', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const first = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await pick();
    const engine = useChatbotStore.getState().engine;
    const kept = conversationId();
    const messages = useChatbotStore.getState().conversation?.messages;
    first.unmount();

    // Another layout's client tree (router.refresh at a sign-in): the same store, the same engine.
    const second = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle(200);
    expect(useChatbotStore.getState().engine).toBe(engine);
    expect(conversationId()).toBe(kept);
    expect(useChatbotStore.getState().conversation?.messages).toBe(messages);
    // The transcript as it was (the pick folded in its menu), not the welcome.
    await waitFor(() =>
      expect(document.querySelector('[role=log]')?.textContent).toContain('Cart')
    );
    expect(document.querySelector('[data-chat-welcome]')).toBeNull();
    second.unmount();
  });

  it('S2: a guest copy is the browser’s (versioned), kept through a page load, cleared 30 minutes after its last turn', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const first = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await pick();
    const kept = conversationId()!;
    const stored = JSON.parse(window.localStorage.getItem(CHATBOT_STORAGE_KEY)!) as {
      version: number;
    };
    expect(stored.version).toBe(CHATBOT_STORAGE_VERSION);
    expect(storedGuest()?.snapshot.conversationId).toBe(kept);
    first.unmount();
    act(() => useOverlayStore.getState().closeAll());

    const ago = (ms: number) => {
      const copy = guestCopy()!;
      act(() =>
        useChatbotStore.setState({
          guest: { probe: { ...copy, at: new Date(Date.now() - ms).toISOString() } },
        })
      );
    };
    // 29 minutes without a turn: the next page continues it.
    await act(() => loadNewPage());
    ago(CHAT_GUEST_IDLE_MS - 60_000);
    const second = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe(kept), { timeout: 5000 });
    second.unmount();

    // 31 minutes: cleared, a new conversation.
    await act(() => loadNewPage());
    ago(CHAT_GUEST_IDLE_MS + 60_000);
    const third = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    act(() => useOverlayStore.getState().openChat());
    await waitFor(() => expect(useChatbotStore.getState().conversation?.status).toBe('waiting'), {
      timeout: 5000,
    });
    expect(conversationId()).not.toBe(kept);
    expect(guestCopy()?.snapshot.conversationId).not.toBe(kept);
    third.unmount();
  });

  it('S2: another tab’s turn shows at once (storage event) and this tab numbers after it', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(reply()).toBeDefined(), { timeout: 5000 });
    const snapshot = await otherTabSnapshot();

    await otherTabWrites({ guest: { probe: { snapshot, at: new Date().toISOString() } } });
    await waitFor(() => expect(conversationId()).toBe(snapshot.conversationId), { timeout: 5000 });
    expect(useChatbotStore.getState().conversation?.messages).toHaveLength(
      snapshot.messages.length
    );

    await act(async () => {
      await useChatbotStore.getState().engine!.choose('a', 'menu');
    });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    const mine = sentTurns().filter((turn) => turn.conversationId === snapshot.conversationId);
    expect(mine[0]?.seq).toBe(snapshot.seq + 1);
    view.unmount();
  });

  it('S2: the turn stash is the browser’s: a page sends what another page stashed; tabs add to it, never overwrite', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const at = new Date().toISOString();
    const stashed = (conversation: string): ChatTurnRow => ({
      conversationId: conversation,
      tenantId: 'probe',
      treeVersion: 3,
      seq: 1,
      at,
      channel: 'web',
      actor: 'bot',
      nodeId: 'menu',
      level: 'L0',
      outputs: [],
      page: '/',
      language: 'en',
    });
    // Another tab's page could not confirm a turn.
    act(() => useChatbotStore.setState({ stash: { probe: [stashed('c-tab-a')] } }));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(reply()).toBeDefined(), { timeout: 5000 });
    expect(useChatbotStore.getState().stash.probe).toBeUndefined();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    expect(sentTurns().some((turn) => turn.conversationId === 'c-tab-a')).toBe(true);

    // This page's turns are not confirmed yet when another tab's stash arrives: both are kept.
    let confirm = () => {};
    mem.append.mockImplementation(() => new Promise<void>((resolve) => (confirm = resolve)));
    await pick();
    act(() => useChatbotStore.setState({ stash: { probe: [stashed('c-tab-b')] } }));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const stash = useChatbotStore.getState().stash.probe ?? [];
    expect(stash.some((row) => row.conversationId === 'c-tab-b')).toBe(true);
    expect(stash.some((row) => row.conversationId === conversationId())).toBe(true);
    mem.append.mockImplementation(async () => {});
    confirm();
    view.unmount();
  });

  it('S2: a copy of another tree (a release published meanwhile) is dropped; a new conversation starts', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    const first = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await pick();
    const kept = conversationId()!;
    first.unmount();

    await act(() => loadNewPage());
    mem.items = [
      {
        ...menuRow,
        version: 4,
        tree: {
          ...menuRow.tree,
          nodes: { ...menuRow.tree.nodes, bye: { kind: 'message', text: { key: 'cart' } } },
        },
      },
    ];
    const second = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(useChatbotStore.getState().conversation?.status).toBe('waiting'), {
      timeout: 5000,
    });
    expect(conversationId()).not.toBe(kept);
    expect(guestCopy()?.snapshot.conversationId).not.toBe(kept);
    expect(errors).toHaveBeenCalledWith(
      '[ChatBot] conversation not opened, a new one starts',
      expect.any(Error)
    );
    second.unmount();
  });

  it('S3: sign-in saves, claims, clears every tab’s copy, then the pro release continues it with its welcome below; no restart on the new facts, a remount meanwhile reopens nothing', async () => {
    const proRow = {
      ...menuRow,
      id: 'r-pro',
      audience: 'pro',
      tree: {
        version: 1,
        welcome: { public: 'welcome' },
        nodes: {
          ...menuRow.tree.nodes,
          welcome: { kind: 'message', text: { key: 'back' }, next: 'menu' },
        },
      },
      messages: { ...menuRow.messages, back: 'Welcome back' },
    };
    mem.items = [menuRow, proRow];
    const chatbot: AIChatbotConfig = {
      bot: 'probe',
      contract: { ...release.contract, audiences: { pro: { tier: 'pro' } } },
    };
    // The host's facts follow the visitor.
    registerChatbotHost(() => ({
      ...implementingHost(),
      facts: { proStatus: mem.visitor.userId === null ? 'none' : 'approved' },
      widget: { defaultOpen: true },
    }));
    let view = render(withBot(<ChatBotMount />, chatbot));
    await pick();
    const guest = conversationId()!;
    expect(guestCopy()?.snapshot.conversationId).toBe(guest);

    const order: string[] = [];
    mem.append.mockImplementation(async () => void order.push('saved'));
    mem.claim.mockImplementation(async (id) => {
      order.push(`claim ${id}`);
      return { claimed: true };
    });
    const unsubscribe = useChatbotStore.subscribe((state, previous) => {
      if (previous.guest.probe && !state.guest.probe) order.push('cleared');
    });
    // The server lists the claimed conversation as the account's latest.
    mem.conversations.mockImplementation(async () => [summary(guest)]);
    mem.conversation.mockImplementation(async (...args) => {
      order.push(`read ${String(args[2])}`);
      return storedTurns(guest);
    });

    mem.visitor = {
      passes: (rule: { tier?: string }) => rule.tier === 'pro',
      userId: 'u1',
      ready: true,
    } as typeof mem.visitor;
    view.rerender(withBot(<ChatBotMount />, chatbot));
    // router.refresh: the whole client tree remounts in the same page.
    view.unmount();
    view = render(withBot(<ChatBotMount />, chatbot));
    await waitFor(
      () => expect(useChatbotStore.getState().conversation?.messages.length).toBeGreaterThan(3),
      { timeout: 5000 }
    );
    unsubscribe();

    expect(order.slice(0, 4)).toEqual(['saved', `claim ${guest}`, 'cleared', `read ${guest}`]);
    expect(mem.claim).toHaveBeenCalledTimes(1);
    const state = useChatbotStore.getState().conversation!;
    expect(state.conversationId).toBe(guest);
    expect(state.messages.slice(0, 3).map((m) => m.id)).toEqual([
      `turn:${guest}:1`,
      `turn:${guest}:2`,
      `turn:${guest}:3`,
    ]);
    // The pro release's welcome below the guest exchange.
    expect(state.messages[3]).toMatchObject({ actor: 'bot', nodeId: 'welcome' });
    expect(guestCopy()).toBeUndefined();
    expect(storedGuest()).toBeUndefined();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    // No restart: every turn belongs to the guest's conversation; the welcome is the pro release's.
    expect(sentTurns().every((turn) => turn.conversationId === guest)).toBe(true);
    expect(sentTurns().some((turn) => turn.nodeId === 'welcome' && turn.audience === 'pro')).toBe(
      true
    );
    view.unmount();
  });

  it('S4: signed in, the account’s conversation is read once per visitor, whatever mounts', async () => {
    registerChatbotHost(implementingHost);
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    mem.conversations.mockImplementation(async () => [summary('c-old')]);
    mem.conversation.mockImplementation(async () => storedTurns('c-old'));
    const first = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe('c-old'), { timeout: 5000 });
    first.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    first.unmount();
    const second = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    second.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
    await settle();
    expect(conversationId()).toBe('c-old');
    expect(mem.conversations).toHaveBeenCalledTimes(1);
    expect(mem.conversation).toHaveBeenCalledTimes(1);
    second.unmount();
  });

  it('S4: another tab saved a turn of the account (its notice): this tab reads the conversation again', async () => {
    registerChatbotHost(implementingHost);
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    mem.conversations.mockImplementation(async () => [summary('c-old')]);
    mem.conversation.mockImplementation(async () => storedTurns('c-old'));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe('c-old'), { timeout: 5000 });
    mem.conversation.mockImplementation(async () => [
      ...storedTurns('c-old'),
      {
        conversationId: 'c-old',
        seq: 4,
        at: new Date().toISOString(),
        actor: 'user',
        nodeId: 'menu',
        input: { choiceId: 'a' },
        outputs: [],
      },
    ]);
    await otherTabWrites({ notice: { probe: { userId: 'u1', conversationId: 'c-old', seq: 4 } } });
    await waitFor(
      () =>
        expect(useChatbotStore.getState().conversation?.messages.at(-1)?.id).toBe('turn:c-old:4'),
      { timeout: 5000 }
    );
    expect(mem.conversations).toHaveBeenCalledTimes(2);
    // Another account's notice is not this visitor's.
    await otherTabWrites({ notice: { probe: { userId: 'u2', conversationId: 'c-new', seq: 9 } } });
    await settle();
    expect(mem.conversations).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('S4: sign-out drops the account’s conversation; the guest starts empty (no copy left in the browser is restored)', async () => {
    registerChatbotHost(() => ({ ...implementingHost(), widget: { defaultOpen: true } }));
    mem.items = [menuRow];
    mem.visitor = { passes: () => false, userId: 'u1', ready: true };
    mem.conversations.mockImplementation(async () => [summary('c-old')]);
    mem.conversation.mockImplementation(async () => storedTurns('c-old'));
    const view = render(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).toBe('c-old'), { timeout: 5000 });
    // A guest copy left in the browser (another tab wrote it before its sign-in).
    const left = await otherTabSnapshot();
    act(() =>
      useChatbotStore.setState({
        guest: { probe: { snapshot: left, at: new Date().toISOString() } },
      })
    );

    mem.visitor = { passes: () => false, userId: null, ready: true };
    view.rerender(withBot(<ChatBotMount />, { bot: 'probe' }));
    await waitFor(() => expect(conversationId()).not.toBe('c-old'), { timeout: 5000 });
    expect(conversationId()).not.toBe(left.conversationId);
    expect(guestCopy()?.snapshot.conversationId).not.toBe(left.conversationId);
    expect(mem.claim).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('busy on a user change (userChangeDelayMs, decision 2026-12-08-chatbot-store S5)', () => {
  const DELAY = 10_000;
  /** A release per audience, each with its own welcome (tree content), the guest's nodes kept. */
  const audienceRow = (audience: string, welcome: string, text: string) => ({
    ...menuRow,
    id: `r-${audience}`,
    audience,
    tree: {
      version: 1,
      welcome: { public: welcome },
      nodes: {
        ...menuRow.tree.nodes,
        [welcome]: { kind: 'message', text: { key: welcome }, next: 'menu' },
      },
    },
    messages: { ...menuRow.messages, [welcome]: text },
  });
  const customerRow = audienceRow('customer', 'study', 'We are studying your request');
  const proRow = audienceRow('pro', 'welcome', 'Welcome, pro');
  const chatbot = (userChangeDelayMs?: number): AIChatbotConfig => ({
    bot: 'probe',
    contract: {
      ...release.contract,
      audiences: { customer: { tier: 'customer' }, pro: { tier: 'pro' } },
    },
    ...(userChangeDelayMs === undefined ? {} : { userChangeDelayMs }),
  });
  /** The signed-in visitor `u1`, passing the rules of `tiers`. */
  const signedIn = (...tiers: string[]) =>
    ({
      passes: (rule: { tier?: string }) => tiers.includes(rule.tier ?? ''),
      userId: 'u1',
      ready: true,
    }) as typeof mem.visitor;
  /** The launcher's busy state (what the widget hands it: dots, disabled). */
  const busy = () => useChatbotStore.getState().busy;
  /** The welcomes in the conversation on screen, in order. */
  const welcomes = () =>
    (useChatbotStore.getState().conversation?.messages ?? [])
      .filter((m) => m.actor === 'bot' && (m.nodeId === 'study' || m.nodeId === 'welcome'))
      .map((m) => m.nodeId);
  const newButton = () =>
    document.querySelector<HTMLButtonElement>(
      'header button[aria-label="chatbot.newConversation"]'
    );
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  /** The server holds what was sent (the account's conversation read back). */
  const served = () => {
    mem.conversations.mockImplementation(async () => {
      const last = sentTurns().at(-1);
      return last ? [summary(last.conversationId, last.audience)] : [];
    });
    mem.conversation.mockImplementation(async (...args) =>
      sentTurns()
        .filter((turn) => turn.conversationId === args[2])
        .map((turn) => ({
          conversationId: turn.conversationId,
          seq: turn.seq,
          at: new Date().toISOString(),
          actor: turn.actor,
          nodeId: turn.nodeId,
          input: turn.input,
          outputs: turn.outputs,
        }))
    );
  };
  /** The visitor's status as the host gives it (a fact the contract may mark `userStatus`). */
  let proStatus = 'none';
  /** A guest chats (a pick), the panel open; returns the view and the conversation. */
  const guestChats = async (config: AIChatbotConfig) => {
    registerChatbotHost(() => ({
      ...implementingHost(),
      facts: { proStatus },
      widget: { defaultOpen: true },
    }));
    mem.items = [menuRow, customerRow, proRow];
    const view = render(withBot(<ChatBotMount />, config));
    await pick();
    served();
    // From the sign-in on, the delay is jumped over (real time still runs: the engine, waitFor).
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    return { view, guest: conversationId()! };
  };
  const becomes = (
    view: ReturnType<typeof render>,
    visitor: typeof mem.visitor,
    config: AIChatbotConfig
  ) =>
    act(async () => {
      mem.visitor = visitor;
      view.rerender(withBot(<ChatBotMount />, config));
      await new Promise((r) => setTimeout(r, 50));
    });

  afterEach(() => {
    vi.useRealTimers();
    proStatus = 'none';
  });

  it('sign-in: busy for the delay (dots, controls off), then the customer welcome below the guest exchange', async () => {
    const config = chatbot(DELAY);
    const { view, guest } = await guestChats(config);
    await becomes(view, signedIn('customer'), config);
    expect(busy()).toBe(true);
    expect(newButton()?.disabled).toBe(true);
    await pass(DELAY - 1000);
    expect(busy()).toBe(true);
    expect(welcomes()).toEqual([]);
    await pass(1000);
    await waitFor(() => expect(welcomes()).toEqual(['study']), { timeout: 5000 });
    expect(busy()).toBe(false);
    expect(newButton()?.disabled).toBe(false);
    expect(conversationId()).toBe(guest);
    view.unmount();
  });

  it('sign-in, the pro approval within the delay: one welcome, the pro one', async () => {
    const config = chatbot(DELAY);
    const { view, guest } = await guestChats(config);
    await becomes(view, signedIn('customer'), config);
    await pass(DELAY / 2);
    await becomes(view, signedIn('customer', 'pro'), config);
    expect(busy()).toBe(true);
    await pass(DELAY);
    await waitFor(() => expect(welcomes()).toEqual(['welcome']), { timeout: 5000 });
    expect(conversationId()).toBe(guest);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    expect(sentTurns().some((turn) => turn.nodeId === 'study')).toBe(false);
    view.unmount();
  });

  it('access change: customer for a while, then the pro approval (late or manual): busy again for the delay, then the pro welcome below the customer one, same conversation', async () => {
    const config = chatbot(DELAY);
    const { view, guest } = await guestChats(config);
    await becomes(view, signedIn('customer'), config);
    await pass(DELAY);
    await waitFor(() => expect(welcomes()).toEqual(['study']), { timeout: 5000 });
    // The customer's welcome is saved; minutes later the approval lands (page still open).
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    await pass(60_000);
    await becomes(view, signedIn('customer', 'pro'), config);
    expect(busy()).toBe(true);
    expect(newButton()?.disabled).toBe(true);
    await pass(DELAY - 1000);
    expect(busy()).toBe(true);
    expect(welcomes()).toEqual(['study']);
    await pass(1000);
    await waitFor(() => expect(welcomes()).toEqual(['study', 'welcome']), { timeout: 5000 });
    expect(busy()).toBe(false);
    expect(conversationId()).toBe(guest);
    view.unmount();
  });

  it('sign-in: the guest exchange continues verbatim, as the guest saw it, whatever the customer release says (:177)', async () => {
    const config = chatbot(DELAY);
    const { view, guest } = await guestChats(config);
    // The customer release words the guest's steps differently.
    mem.items = [
      menuRow,
      {
        ...customerRow,
        id: 'r-customer-4',
        version: 4,
        messages: { ...customerRow.messages, hi: 'Hi there, customer', cart: 'Basket' },
      },
      proRow,
    ];
    await becomes(view, signedIn('customer'), config);
    await pass(DELAY);
    await waitFor(() => expect(welcomes()).toEqual(['study']), { timeout: 5000 });
    expect(conversationId()).toBe(guest);
    const [first] = useChatbotStore.getState().conversation!.messages;
    expect(first).toMatchObject({
      id: `turn:${guest}:1`,
      outputs: [{ type: 'text', text: { key: 'hi', rendered: 'Hello' } }, expect.anything()],
    });
    const log = () => document.querySelector('[role=log]')?.textContent ?? '';
    // The new bot lines show after their typing dots.
    await pass(10_000);
    await waitFor(() => expect(log()).toContain('Basket'), { timeout: 5000 });
    // The guest's lines as the guest saw them; the customer's welcome in the customer's words.
    expect(log()).toContain('Hello');
    expect(log()).toContain('Cart');
    expect(log()).toContain('Hi there, customer');
    view.unmount();
  }, 15000);

  it('status change (an application sent: none → pending, same audience): busy for the delay, then the tree’s welcome below, same conversation', async () => {
    const base = chatbot(DELAY);
    const config: AIChatbotConfig = {
      ...base,
      contract: { ...base.contract!, facts: [{ name: 'proStatus', type: 'string', userStatus: true }] },
    };
    const { view, guest } = await guestChats(config);
    await becomes(view, signedIn('customer'), config);
    await pass(DELAY);
    await waitFor(() => expect(welcomes()).toEqual(['study']), { timeout: 5000 });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    proStatus = 'pending';
    await becomes(view, signedIn('customer'), config);
    expect(busy()).toBe(true);
    expect(newButton()?.disabled).toBe(true);
    await pass(DELAY - 1000);
    expect(busy()).toBe(true);
    expect(welcomes()).toEqual(['study']);
    await pass(1000);
    await waitFor(() => expect(welcomes()).toEqual(['study', 'study']), { timeout: 5000 });
    expect(busy()).toBe(false);
    expect(conversationId()).toBe(guest);
    view.unmount();
  });

  it('sign-out: busy for the delay, then an empty guest conversation', async () => {
    const config = chatbot(DELAY);
    const { view, guest } = await guestChats(config);
    await becomes(view, signedIn('customer'), config);
    await pass(DELAY);
    await waitFor(() => expect(welcomes()).toEqual(['study']), { timeout: 5000 });
    await becomes(view, { passes: () => false, userId: null, ready: true }, config);
    expect(busy()).toBe(true);
    await pass(DELAY - 1000);
    expect(busy()).toBe(true);
    expect(conversationId()).toBe(guest);
    await pass(1000);
    await waitFor(() => expect(conversationId()).not.toBe(guest), { timeout: 5000 });
    expect(busy()).toBe(false);
    const messages = useChatbotStore.getState().conversation?.messages ?? [];
    expect(messages.some((m) => m.id.startsWith(`turn:${guest}:`))).toBe(false);
    expect(welcomes()).toEqual([]);
    view.unmount();
  });

  it('0 (the default): no freeze, the welcome as soon as the release is read', async () => {
    const config = chatbot();
    const { view, guest } = await guestChats(config);
    const seen: boolean[] = [];
    const unsubscribe = useChatbotStore.subscribe((state) => seen.push(state.userChange));
    await becomes(view, signedIn('customer'), config);
    await waitFor(() => expect(welcomes()).toEqual(['study']), { timeout: 5000 });
    expect(conversationId()).toBe(guest);
    expect(seen.includes(true)).toBe(false);
    unsubscribe();
    view.unmount();
  });
});
