// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.transition.test.tsx
// A visitor change (sign-in, sign-out, plan change) keeps the launcher in place, disabled and busy,
// until the new visitor's release is read, then the widget restarts on it; only the current
// audience's release is ever read (the old audience's query is disabled once read).

import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext, useOverlayStore } from '@donotdev/core';
import type { AppConfig, ChatRelease } from '@donotdev/core';

const mem = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  /** Audience (`role/tier`) whose read has not answered yet. */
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
    const value = (field: string) =>
      String(options.queryOptions.where?.find((clause) => clause.field === field)?.value);
    const audience = `${value('role')}/${value('tier')}`;
    const enabled = options.enabled !== false;
    mem.calls.push({ audience, enabled });
    const waiting = enabled && mem.held === audience;
    return {
      items: waiting ? [] : [{ id: audience, status: 'available', ...releaseOf(value('role'), value('tier')) }],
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
// The bot's chunk, loaded by the mount on intent: imported first so its first load is not timed.
import '../ChatBot';
import { ChatBotMount } from '../../ChatBotMount';

function releaseOf(role: string, tier: string): ChatRelease {
  return {
    tenantId: 'shop',
    version: 1,
    role,
    tier,
    language: 'en',
    namespace: 'shopBot',
    tree: {
      version: 1,
      roots: [{ node: 'hi' }],
      nodes: { hi: { kind: 'message', text: { key: 'hi' } } },
    },
    messages: { hi: 'Hello' },
    contract: { facts: [], params: [], actions: [], lookups: [], cards: [] },
  } as ChatRelease;
}

const config: AppConfig = { ai: { chatbot: { bot: 'shop' } } };
const withBot = (children: ReactNode) => (
  <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>
);
const session = (signedIn: boolean, role: string, tier: string) => ({
  status: 'ready',
  isAuthenticated: signedIn,
  userRole: role,
  userTier: tier,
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

afterEach(() => {
  act(() => useOverlayStore.getState().closeAll());
  vi.restoreAllMocks();
});

describe('a visitor change keeps the launcher in place', () => {
  it('first load: nothing; then the launcher; a sign-in keeps it, busy, until the new tree is read', async () => {
    mem.auth = session(false, 'guest', 'free');
    mem.held = 'guest/free';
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

    mem.auth = session(true, 'user', 'pro');
    mem.held = 'user/pro';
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
    mem.auth = session(false, 'guest', 'free');
    const view = render(withBot(<ChatBotMount />));
    await settle();
    // Read once, then disabled: a cache reset could not refetch it.
    expect(mem.calls.at(-1)).toEqual({ audience: 'guest/free', enabled: false });

    mem.auth = session(true, 'user', 'pro');
    const before = mem.calls.length;
    view.rerender(withBot(<ChatBotMount />));
    await settle();
    const after = mem.calls.slice(before);
    expect(after.some((call) => call.audience === 'guest/free' && call.enabled)).toBe(false);
    expect(after.some((call) => call.audience === 'user/pro' && call.enabled)).toBe(true);
    view.unmount();
  });
});
