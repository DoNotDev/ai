// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/useChatbot.test.tsx
// The SSOT hook off and before the runtime mounts (degraded / initializing, actions reject), the
// host registry (no host: the built-in one), and the visitor's role and tier read from
// @donotdev/auth (the release query asks for them).

import { act, render, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  AppConfigContext,
  DEGRADED_CHATBOT_API,
  DoNotDevError,
  ERROR_CODES,
} from '@donotdev/core';
import type { AppConfig, ChatbotAPI } from '@donotdev/core';

const mem = vi.hoisted(() => ({ queries: [] as unknown[] }));

// A signed-in pro subscriber (the auth package's hook, by key).
vi.mock('@donotdev/auth', () => ({
  useAuth: (key: string) =>
    ({
      status: 'ready',
      isAuthenticated: true,
      userRole: 'user',
      userTier: 'pro',
    })[key],
}));
vi.mock('@donotdev/crud', () => ({
  useCrudList: (_entity: unknown, options: { queryOptions: unknown }) => {
    mem.queries.push(options.queryOptions);
    return { items: [], loading: false, error: null };
  },
  getCrudService: () => {
    throw new Error('no CRUD service in this test');
  },
}));

import { getChatbotHostHook, hasChatbotHost, registerChatbotHost } from '../../host';
import { useChatbot } from '../../useChatbot';
import { ChatBot } from '../ChatBot';
import { useChatbotVisitor } from '../visitor';

const config = (chatbot?: AppConfig['ai']): AppConfig => (chatbot ? { ai: chatbot } : {});
const wrapper =
  (value: AppConfig) =>
  ({ children }: { children: ReactNode }) => (
    <AppConfigContext.Provider value={value}>{children}</AppConfigContext.Provider>
  );

describe('useChatbot', () => {
  it('off (no ai.chatbot): every key is the degraded value', () => {
    const keys: (keyof ChatbotAPI)[] = [
      'status',
      'isAvailable',
      'isOpen',
      'unread',
      'messages',
      'choices',
      'form',
      'canType',
      'conversationId',
    ];
    for (const key of keys) {
      const { result } = renderHook(() => useChatbot(key), { wrapper: wrapper(config()) });
      expect(result.current).toEqual(DEGRADED_CHATBOT_API[key]);
    }
    const { result } = renderHook(() => useChatbot('choose'), { wrapper: wrapper(config()) });
    expect(result.current).toBe(DEGRADED_CHATBOT_API.choose);
  });

  it('configured but not running yet: initializing, engine actions reject (unavailable), window actions are stable', async () => {
    const value = config({ chatbot: { bot: 'shop' } });
    const status = renderHook(() => useChatbot('status'), { wrapper: wrapper(value) });
    expect(status.result.current).toBe('initializing');
    const choose = renderHook(() => useChatbot('choose'), { wrapper: wrapper(value) });
    await expect(choose.result.current('x')).rejects.toMatchObject({
      code: ERROR_CODES.UNAVAILABLE,
    });
    await expect(choose.result.current('x')).rejects.toBeInstanceOf(DoNotDevError);
    const open = renderHook(() => useChatbot('open'), { wrapper: wrapper(value) });
    const first = open.result.current;
    open.rerender();
    expect(open.result.current).toBe(first);
    const isOpen = renderHook(() => useChatbot('isOpen'), { wrapper: wrapper(value) });
    act(() => first());
    isOpen.rerender();
    expect(isOpen.result.current).toBe(true);
  });
});

describe('host registration', () => {
  it('no host registered: the built-in host (ready, no app part); a registration replaces it', () => {
    expect(hasChatbotHost()).toBe(false);
    const builtin = getChatbotHostHook();
    expect(renderHook(() => builtin()).result.current).toEqual({ ready: true });
    const useHost = () => ({ ready: false });
    registerChatbotHost(useHost);
    expect(hasChatbotHost()).toBe(true);
    expect(getChatbotHostHook()).toBe(useHost);
  });
});

describe('visitor from @donotdev/auth', () => {
  it('role, tier and signed-in state from the session; the release query asks for them', async () => {
    expect(renderHook(() => useChatbotVisitor()).result.current).toEqual({
      role: 'user',
      tier: 'pro',
      signedIn: true,
      ready: true,
    });
    registerChatbotHost(() => ({ ready: true }));
    const view = render(<ChatBot />, { wrapper: wrapper(config({ chatbot: { bot: 'shop' } })) });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(mem.queries[0]).toMatchObject({
      where: expect.arrayContaining([
        { field: 'role', operator: '==', value: 'user' },
        { field: 'tier', operator: '==', value: 'pro' },
      ]),
    });
    view.unmount();
  });
});
