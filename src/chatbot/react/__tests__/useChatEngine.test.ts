// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ChatFacts, ChatTenant } from '@donotdev/core';
import { getI18nInstance } from '@donotdev/core';

import type { ChatTextParams } from '../helpers';
import { CHAT_PERSIST_PREFIX, useChatEngine } from '../useChatEngine';

const tenant: ChatTenant = {
  id: 't',
  namespace: 'chat',
  tree: {
    version: 1,
    roots: [{ node: 'hi' }],
    nodes: { hi: { kind: 'message', text: { key: 'hi' } } },
  },
};

describe('useChatEngine', () => {
  it('creates one idle engine per mount and does not start it', () => {
    const { result, rerender } = renderHook(() =>
      useChatEngine({ tenant, facts: {} })
    );
    const first = result.current.engine;
    rerender();
    expect(result.current.engine).toBe(first);
    expect(result.current.state.status).toBe('idle');
  });

  it('restarts only when a watched fact changes after the conversation started', async () => {
    const { result, rerender } = renderHook(
      ({ facts }: { facts: ChatFacts }) =>
        useChatEngine({ tenant, facts, restartOnFacts: ['signedIn'] }),
      { initialProps: { facts: { signedIn: false, page: 'a' } as ChatFacts } }
    );
    // Not started: a watched change must not start anything.
    rerender({ facts: { signedIn: true, page: 'a' } });
    expect(result.current.state.status).toBe('idle');

    await act(() => result.current.engine.start());
    const conversation = result.current.state.conversationId;

    rerender({ facts: { signedIn: true, page: 'b' } }); // unwatched
    expect(result.current.state.conversationId).toBe(conversation);

    await act(async () => {
      rerender({ facts: { signedIn: false, page: 'b' } }); // watched
    });
    expect(result.current.state.conversationId).not.toBe(conversation);
  });

  describe('persist', () => {
    const menuTenant: ChatTenant = {
      id: 'p',
      namespace: 'chat',
      tree: {
        version: 1,
        roots: [{ node: 'menu' }],
        nodes: {
          menu: { kind: 'menu', text: { key: 'q' }, choices: [{ id: 'a', label: { key: 'a' }, next: 'menu' }] },
        },
      },
    };
    const key = `${CHAT_PERSIST_PREFIX}p`;

    it('saves a settled conversation and restores it on the next mount', async () => {
      window.sessionStorage.clear();
      const first = renderHook(() => useChatEngine({ tenant: menuTenant, facts: { signedIn: true }, restartOnFacts: ['signedIn'], persist: true }));
      await act(() => first.result.current.engine.start());
      await act(() => first.result.current.engine.choose('a'));
      const conversation = first.result.current.state.conversationId;
      expect(window.sessionStorage.getItem(key)).not.toBeNull();
      first.unmount();

      const second = renderHook(() => useChatEngine({ tenant: menuTenant, facts: { signedIn: true }, restartOnFacts: ['signedIn'], persist: true }));
      expect(second.result.current.state.status).toBe('waiting');
      expect(second.result.current.state.conversationId).toBe(conversation);
      expect(second.result.current.state.messages).toHaveLength(3);
    });

    it('discards it when a restartOnFacts value changed or the stored data is invalid', async () => {
      window.sessionStorage.clear();
      const first = renderHook(() => useChatEngine({ tenant: menuTenant, facts: { signedIn: true }, restartOnFacts: ['signedIn'], persist: true }));
      await act(() => first.result.current.engine.start());
      first.unmount();

      const other = renderHook(() => useChatEngine({ tenant: menuTenant, facts: { signedIn: false }, restartOnFacts: ['signedIn'], persist: true }));
      expect(other.result.current.state.status).toBe('idle');
      expect(window.sessionStorage.getItem(key)).toBeNull();
      other.unmount();

      window.sessionStorage.setItem(key, '{not json');
      const broken = renderHook(() => useChatEngine({ tenant: menuTenant, facts: {}, persist: true }));
      expect(broken.result.current.state.status).toBe('idle');
      expect(window.sessionStorage.getItem(key)).toBeNull();
    });

    it('without persist nothing is stored', async () => {
      window.sessionStorage.clear();
      const { result } = renderHook(() => useChatEngine({ tenant: menuTenant, facts: {} }));
      await act(() => result.current.engine.start());
      expect(window.sessionStorage.getItem(key)).toBeNull();
    });

    it('an app store (async) restores the conversation and receives every save', async () => {
      const data = new Map<string, string>();
      const store = {
        load: async (k: string) => data.get(k) ?? null,
        save: async (k: string, v: string) => {
          data.set(k, v);
        },
        remove: async (k: string) => {
          data.delete(k);
        },
      };
      const first = renderHook(() => useChatEngine({ tenant: menuTenant, facts: {}, persist: store }));
      await act(() => first.result.current.engine.start());
      const conversation = first.result.current.state.conversationId;
      expect(data.has(key)).toBe(true);
      first.unmount();

      const second = renderHook(() => useChatEngine({ tenant: menuTenant, facts: {}, persist: store }));
      await act(async () => {});
      expect(second.result.current.state.conversationId).toBe(conversation);
      expect(second.result.current.state.status).toBe('waiting');
    });
  });

  it('translates tenant texts with the live params (tree params win); new params never restart', async () => {
    getI18nInstance().addResourceBundle('en', 'liveChat', {
      min: 'Minimum {{minimum}}',
      ship: 'To {{countries, list}} by {{carrier}}',
    });
    const live: ChatTenant = { ...tenant, namespace: 'liveChat' };
    const { result, rerender } = renderHook(
      ({ params }) => useChatEngine({ tenant: live, facts: {}, params }),
      { initialProps: { params: { minimum: '€30', carrier: 'DHL' } as ChatTextParams } }
    );
    await act(() => result.current.engine.start());
    const conversation = result.current.state.conversationId;
    const messages = result.current.state.messages;
    expect(result.current.translate({ key: 'min' })).toBe('Minimum €30');
    expect(
      result.current.translate({ key: 'ship', params: { countries: ['France', 'Korea'], carrier: 'UPS' } })
    ).toBe('To France and Korea by UPS');

    rerender({ params: { minimum: '€40', carrier: 'DHL' } });
    expect(result.current.translate({ key: 'min' })).toBe('Minimum €40');
    expect(result.current.state.conversationId).toBe(conversation);
    expect(result.current.state.messages).toBe(messages);
  });
});

