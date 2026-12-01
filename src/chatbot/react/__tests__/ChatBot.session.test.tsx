// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.session.test.tsx
// The release read happens in the browser only (never during the server render: a prerendered or
// cached page would carry its build-time release) and waits for the session: nothing while auth
// is initializing; once it resolves signed out, the guest/free release; a signed-in visitor reads
// only its own role and tier. Always fresh (staleTime 0: a cached copy never stands in).

import { act, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext } from '@donotdev/core';
import type { AppConfig, QueryOptions } from '@donotdev/core';

const mem = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  /** Queries the bot enabled (a disabled read sends nothing). */
  reads: [] as QueryOptions[],
  staleTimes: [] as (number | undefined)[],
}));

vi.mock('@donotdev/auth', () => ({
  useAuth: (key: string) => mem.auth[key],
}));
vi.mock('@donotdev/crud', () => ({
  useCrudList: (
    _entity: unknown,
    options: { queryOptions: QueryOptions; enabled?: boolean; staleTime?: number }
  ) => {
    if (options.enabled !== false && !mem.reads.includes(options.queryOptions)) {
      mem.reads.push(options.queryOptions);
      mem.staleTimes.push(options.staleTime);
    }
    return { items: [], loading: options.enabled !== false, fetching: false, error: null };
  },
  getCrudService: () => {
    throw new Error('no CRUD service in this test');
  },
}));

import { registerChatbotHost } from '../../host';
import { ChatBot } from '../ChatBot';

const config: AppConfig = { ai: { chatbot: { bot: 'shop' } } };
const withBot = (children: ReactNode) => (
  <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>
);

/** Role and tier of each enabled read. */
const audiences = () =>
  mem.reads.map((query) =>
    (query.where ?? [])
      .filter((clause) => clause.field === 'role' || clause.field === 'tier')
      .map((clause) => String(clause.value))
      .join('/')
  );

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

const session = (status: string, signedIn: boolean, role: string, tier: string) => ({
  status,
  isAuthenticated: signedIn,
  userRole: role,
  userTier: tier,
});

beforeEach(() => {
  mem.reads = [];
  mem.staleTimes = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  registerChatbotHost(() => ({ ready: true }));
});

describe('release read and the session', () => {
  it('never reads during the server render; reads on mount in the browser, always fresh', async () => {
    mem.auth = session('ready', false, 'guest', 'free');
    renderToString(withBot(<ChatBot />));
    expect(mem.reads).toEqual([]);
    const view = render(withBot(<ChatBot />));
    await settle();
    expect(audiences()).toEqual(['guest/free']);
    expect(mem.staleTimes).toEqual([0]);
    view.unmount();
  });

  it('reads nothing while auth initializes, then the guest/free release once it resolves signed out', async () => {
    mem.auth = session('initializing', false, 'guest', 'free');
    const view = render(withBot(<ChatBot />));
    await settle();
    expect(mem.reads).toEqual([]);

    mem.auth = session('ready', false, 'guest', 'free');
    view.rerender(withBot(<ChatBot />));
    await settle();
    expect(audiences()).toEqual(['guest/free']);
    view.unmount();
  });

  it('a signed-in visitor reads only its own role and tier (never the guest release first)', async () => {
    mem.auth = session('initializing', false, 'guest', 'free');
    const view = render(withBot(<ChatBot />));
    await settle();
    mem.auth = session('ready', true, 'user', 'pro');
    view.rerender(withBot(<ChatBot />));
    await settle();
    expect(audiences()).toEqual(['user/pro']);
    view.unmount();
  });
});
