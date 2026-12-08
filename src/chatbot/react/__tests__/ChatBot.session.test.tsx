// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatBot.session.test.tsx
// The release read happens in the browser only (never during the server render: a prerendered or
// cached page would carry its build-time release) and waits for the session: nothing while auth
// is initializing; once it resolves signed out, the `public` release; a signed-in visitor reads
// only its own audiences. Always fresh (staleTime 0: a cached copy never stands in).

import { act, cleanup, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { resetChatbotStore } from './resetChatbotStore';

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

/** Audiences asked by each enabled read. */
const audiences = () =>
  mem.reads.map((query) =>
    (query.where ?? [])
      .filter((clause) => clause.field === 'audience')
      .flatMap((clause) => clause.value as string[])
      .join('/')
  );

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

const session = (status: string, signedIn: boolean, tier: string | null) => ({
  status,
  isAuthenticated: signedIn,
  user: signedIn ? { id: 'u1' } : null,
  // The page-access check: the contract's rules (`required`, `tier`) against the session.
  can: {
    navigate: (rule: { required: boolean; tier?: string }) =>
      (!rule.required || signedIn) && (rule.tier === undefined || rule.tier === tier),
  },
});

beforeEach(() => {
  mem.reads = [];
  mem.staleTimes = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  registerChatbotHost(() => ({ ready: true }));
});

afterEach(async () => {
  // The release read is kept in the bot's store: each test starts from an empty store.
  cleanup();
  await act(() => resetChatbotStore());
});

describe('release read and the session', () => {
  it('never reads during the server render; reads on mount in the browser, always fresh', async () => {
    mem.auth = session('ready', false, null);
    renderToString(withBot(<ChatBot />));
    expect(mem.reads).toEqual([]);
    const view = render(withBot(<ChatBot />));
    await settle();
    expect(audiences()).toEqual(['public']);
    expect(mem.staleTimes).toEqual([0]);
    view.unmount();
  });

  it('reads nothing while auth initializes, then the public release once it resolves signed out', async () => {
    mem.auth = session('initializing', false, null);
    const view = render(withBot(<ChatBot />));
    await settle();
    expect(mem.reads).toEqual([]);

    mem.auth = session('ready', false, null);
    view.rerender(withBot(<ChatBot />));
    await settle();
    expect(audiences()).toEqual(['public']);
    view.unmount();
  });

  it('a signed-in visitor reads only its own audiences (never the public release alone first)', async () => {
    mem.auth = session('initializing', false, null);
    const view = render(withBot(<ChatBot />));
    await settle();
    mem.auth = session('ready', true, 'pro');
    view.rerender(withBot(<ChatBot />));
    await settle();
    expect(audiences()).toEqual(['public/customer/pro']);
    view.unmount();
  });
});
