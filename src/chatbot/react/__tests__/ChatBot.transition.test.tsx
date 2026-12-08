// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.transition.test.tsx
// A visitor change (sign-in, sign-out, plan change) keeps the launcher in place, disabled and busy,
// until the new visitor's release is read, then the widget restarts on it; only the current
// audience's release is ever read (the old audience's query is disabled once read).

import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext, useOverlayStore } from '@donotdev/core';
import type { AppConfig, ChatRelease } from '@donotdev/core';

const mem = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  /** Audiences (`public/customer/pro`) whose read has not answered yet. */
  held: null as string | null,
  calls: [] as { audience: string; enabled: boolean }[],
}));

vi.mock('@donotdev/auth', () => ({
  useAuth: (key: string) => mem.auth[key],
}));
vi.mock('@donotdev/crud', () => ({
  useCrudList: (
    _entity: unknown,
    options: {
      queryOptions: { where?: { field: string; value: unknown }[] };
      enabled?: boolean;
    }
  ) => {
    const levels = (options.queryOptions.where?.find((clause) => clause.field === 'audience')
      ?.value ?? []) as string[];
    const audience = levels.join('/');
    const enabled = options.enabled !== false;
    mem.calls.push({ audience, enabled });
    const waiting = enabled && mem.held === audience;
    return {
      items: waiting ? [] : levels.map((level) => ({ id: level, status: 'available', ...releaseOf(level) })),
      loading: waiting,
      fetching: false,
      error: null,
    };
  },
  getCrudService: () => {
    throw new Error('no CRUD service in this test');
  },
}));

import { registerChatbotHost, registerChatbotLauncher } from '../../host';
import { resetChatbotStore } from './resetChatbotStore';
// The bot's chunk, loaded by the mount on intent: imported first so its first load is not timed.
import '../ChatBot';
import { ChatBotMount } from '../../ChatBotMount';

function releaseOf(audience: string): ChatRelease {
  return {
    tenantId: 'shop',
    version: 1,
    audience,
    language: 'en',
    namespace: 'shopBot',
    tree: {
      version: 1,
      welcome: { public: 'hi' },
      nodes: { hi: { kind: 'message', text: { key: 'hi' } } },
    },
    messages: { hi: 'Hello' },
    contract: { facts: [], params: [], actions: [], lookups: [], cards: [] },
  } as ChatRelease;
}

const config: AppConfig = {
  ai: {
    chatbot: {
      bot: 'shop',
      contract: {
        facts: [],
        params: [],
        actions: [],
        lookups: [],
        cards: [],
        audiences: { customer: { required: true }, pro: { tier: 'pro' } },
      },
    },
  },
};
const withBot = (children: ReactNode) => (
  <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>
);
const session = (signedIn: boolean, tier: string | null) => ({
  status: 'ready',
  isAuthenticated: signedIn,
  user: signedIn ? { id: 'u1' } : null,
  // The page-access check: the contract's rules (`required`, `tier`) against the session.
  can: {
    navigate: (rule: { required: boolean; tier?: string }) =>
      (!rule.required || signedIn) && (rule.tier === undefined || rule.tier === tier),
  },
});
const launcher = () => document.querySelector<HTMLButtonElement>('[aria-label="l"]');
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

beforeEach(() => {
  registerChatbotLauncher({ label: { key: 'l' }, avatar: () => null, preloadAfterMs: 0 });
  mem.held = null;
  mem.calls = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  registerChatbotHost(() => ({
    ready: true,
    }));
});

afterEach(async () => {
  act(() => useOverlayStore.getState().closeAll());
  // The bot's state is the store's, not the mount's: each test starts from an empty store.
  cleanup();
  await act(() => resetChatbotStore());
  vi.restoreAllMocks();
});

describe('a visitor change keeps the launcher in place', () => {
  it('first load: nothing; then the launcher; a sign-in keeps it, busy, until the new tree is read', async () => {
    mem.auth = session(false, null);
    mem.held = 'public';
    const view = render(withBot(<ChatBotMount />));
    await settle();
    // The launcher is in the page before the bot's release is read: at rest, not busy.
    expect(launcher()).not.toBeNull();
    expect(launcher()?.getAttribute('aria-busy')).toBeNull();

    mem.held = null;
    view.rerender(withBot(<ChatBotMount />));
    await settle();
    expect(launcher()).not.toBeNull();
    expect(launcher()?.disabled).toBe(false);
    expect(launcher()?.getAttribute('aria-busy')).toBeNull();

    mem.auth = session(true, 'pro');
    mem.held = 'public/customer/pro';
    view.rerender(withBot(<ChatBotMount />));
    await settle();
    expect(launcher()).not.toBeNull();
    expect(launcher()?.disabled).toBe(true);
    expect(launcher()?.getAttribute('aria-busy')).toBe('true');
    expect(document.body.textContent).toContain('chatbot.busy');

    mem.held = null;
    view.rerender(withBot(<ChatBotMount />));
    await settle();
    expect(launcher()?.disabled).toBe(false);
    expect(launcher()?.getAttribute('aria-busy')).toBeNull();
    view.unmount();
  });

  it('the previous audience is never read again once the visitor changed', async () => {
    mem.auth = session(false, null);
    const view = render(withBot(<ChatBotMount />));
    await settle();
    // Read once, then disabled: a cache reset could not refetch it.
    expect(mem.calls.at(-1)).toEqual({ audience: 'public', enabled: false });

    mem.auth = session(true, 'pro');
    const before = mem.calls.length;
    view.rerender(withBot(<ChatBotMount />));
    await settle();
    const after = mem.calls.slice(before);
    expect(after.some((call) => call.audience === 'public' && call.enabled)).toBe(false);
    expect(after.some((call) => call.audience === 'public/customer/pro' && call.enabled)).toBe(true);
    view.unmount();
  });
});
