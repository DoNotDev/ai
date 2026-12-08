// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/widgetEngine.test.tsx
// A widget hands its props to the store, which owns the engine: created once per tenant tree,
// opened once from its source, never per mount (a remount reads the same engine and
// conversation); facts, the live params and the turns stored verbatim.

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatTenant, ChatTurnRecord } from '@donotdev/core';
import { getI18nInstance } from '@donotdev/core';

import type { ChatEngineSnapshot } from '../../types';
import { useChatbotStore } from '../../useChatbot';
import type { ChatConversationSource, ChatResume } from '../botRuntime';
import { ChatWidget } from '../ChatWidget';
import type { ChatTextParams } from '../helpers';
import type { ChatWidgetProps } from '../types';
import { resetChatbotStore } from './resetChatbotStore';

const tenant: ChatTenant = {
  id: 't',
  namespace: 'chat',
  tree: {
    version: 1,
    welcome: { public: 'hi' },
    nodes: { hi: { kind: 'message', text: { key: 'hi' } } },
  },
};

/** The bot as the store holds it. */
const bot = () => {
  const state = useChatbotStore.getState();
  return {
    engine: state.engine,
    state: state.conversation,
    opening: state.opening,
    translate: state.translate!,
  };
};

/** Mounts a headless widget (its props handed to the store); `rerender` hands new props. */
function mount(props: ChatWidgetProps) {
  const view = render(<ChatWidget headless {...props} />);
  return {
    rerender: (next: ChatWidgetProps) => view.rerender(<ChatWidget headless {...next} />),
    unmount: view.unmount,
  };
}

afterEach(async () => {
  // A widget left mounted would create its engine again in the emptied store.
  cleanup();
  await act(() => resetChatbotStore());
});

describe('a widget’s engine (the store’s)', () => {
  it('the store creates one idle engine per bot, attached for useChatbot, and does not start it', () => {
    const view = mount({ tenant, facts: {} });
    const first = bot().engine;
    expect(first).not.toBeNull();
    view.rerender({ tenant, facts: {} });
    expect(bot().engine).toBe(first);
    expect(bot().state?.status).toBe('idle');
  });

  it('a remount (unmount, then a new mount) reopens nothing: the same engine and conversation', async () => {
    const open = vi.fn(async (): Promise<ChatResume | null> => null);
    const first = mount({ tenant, facts: {}, conversation: { open } });
    await act(async () => {});
    await act(() => bot().engine!.start());
    const engine = bot().engine;
    const conversation = bot().state?.conversationId;
    first.unmount();
    // Unmounting changes nothing: the engine stays attached.
    expect(useChatbotStore.getState().engine).toBe(engine);

    mount({ tenant, facts: {}, conversation: { open } });
    await act(async () => {});
    expect(bot().engine).toBe(engine);
    expect(bot().state?.conversationId).toBe(conversation);
    expect(bot().state?.status).toBe('waiting');
    expect(bot().opening).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('another tree is another engine (opened again)', async () => {
    const open = vi.fn(async (): Promise<ChatResume | null> => null);
    const view = mount({ tenant, facts: {}, conversation: { open } });
    await act(async () => {});
    const first = bot().engine;
    const changed: ChatTenant = {
      ...tenant,
      tree: { ...tenant.tree, nodes: { hi: { kind: 'message', text: { key: 'bye' } } } },
    };
    view.rerender({ tenant: changed, facts: {}, conversation: { open } });
    await act(async () => {});
    expect(bot().engine).not.toBe(first);
    expect(useChatbotStore.getState().engine).toBe(bot().engine);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('stores each turn verbatim: every displayed text as the visitor saw it, with that moment’s live values', async () => {
    getI18nInstance().addResourceBundle('en', 'verbatimChat', { q: 'Minimum {{minimum}}', a: 'Yes' });
    const menu: ChatTenant = {
      id: 'v',
      namespace: 'verbatimChat',
      tree: {
        version: 1,
        welcome: { public: 'menu' },
        nodes: {
          menu: { kind: 'menu', text: { key: 'q' }, choices: [{ id: 'a', label: { key: 'a' }, next: 'menu' }] },
        },
      },
    };
    const turns: ChatTurnRecord[] = [];
    const props = (minimum: string): ChatWidgetProps => ({
      tenant: menu,
      facts: {},
      params: { minimum },
      onTurn: (turn) => void turns.push(turn),
    });
    const view = mount(props('€30'));
    await act(() => bot().engine!.start());
    view.rerender(props('€40'));
    await act(() => bot().engine!.choose('a'));
    const choices = { type: 'choices', nodeId: 'menu', choices: [{ id: 'a', label: { key: 'a', rendered: 'Yes' } }] };
    expect(turns.map((turn) => turn.outputs)).toEqual([
      [{ type: 'text', text: { key: 'q', rendered: 'Minimum €30' } }, choices],
      // The pick: the label tapped.
      [{ type: 'text', text: { key: 'a', rendered: 'Yes' } }],
      [{ type: 'text', text: { key: 'q', rendered: 'Minimum €40' } }, choices],
    ]);
    // Live messages keep their keys (translated as they show).
    expect(bot().state!.messages[0]!.outputs[0]).toEqual({ type: 'text', text: { key: 'q' } });
  });

  describe('conversation (its source)', () => {
    const menuTenant: ChatTenant = {
      id: 'p',
      namespace: 'chat',
      tree: {
        version: 1,
        welcome: { public: 'menu' },
        nodes: {
          menu: { kind: 'menu', text: { key: 'q' }, choices: [{ id: 'a', label: { key: 'a' }, next: 'menu' }] },
        },
      },
    };

    /** A source answering `found` (once `release()` is called when `held`), recording `keep`. */
    function sourceOf(found: ChatResume | null | Error, held = false) {
      const kept: (string | null)[] = [];
      let release = () => {};
      const gate = held ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
      const source: ChatConversationSource = {
        open: async () => {
          await gate;
          if (found instanceof Error) throw found;
          return found;
        },
        keep: (snapshot) => kept.push(snapshot?.conversationId ?? null),
      };
      return { source, kept, release: () => release() };
    }

    it('keeps every settled state, and null at once on a restart', async () => {
      const { source, kept } = sourceOf(null);
      mount({ tenant: menuTenant, facts: {}, conversation: source });
      await act(async () => {});
      expect(bot().opening).toBe(false);
      await act(() => bot().engine!.start());
      const first = bot().state!.conversationId;
      await act(() => bot().engine!.restart());
      const second = bot().state!.conversationId;
      expect(kept).toEqual([first, null, second]);
    });

    it('restores a snapshot it opens; opening until it settled', async () => {
      const first = mount({ tenant: menuTenant, facts: {} });
      await act(() => bot().engine!.start());
      await act(() => bot().engine!.choose('a'));
      const snapshot = JSON.parse(JSON.stringify(bot().engine!.snapshot())) as ChatEngineSnapshot;
      first.unmount();
      // A new page: the store starts empty.
      await act(() => resetChatbotStore());

      const { source, release } = sourceOf({ snapshot }, true);
      mount({ tenant: menuTenant, facts: {}, conversation: source });
      expect(bot().opening).toBe(true);
      expect(bot().state!.status).toBe('idle');
      await act(async () => release());
      expect(bot().opening).toBe(false);
      expect(bot().state!.status).toBe('waiting');
      expect(bot().state!.conversationId).toBe(snapshot.conversationId);
      expect(bot().state!.messages).toHaveLength(3);
    });

    it('resumes a rebuilt conversation, with the welcome below when asked', async () => {
      const conversation = {
        conversationId: 'stored',
        seq: 2,
        messages: [
          { id: 'turn:stored:1', actor: 'bot' as const, nodeId: 'menu', at: '2026-12-07T10:00:00.000Z', seq: 1, conversationId: 'stored', outputs: [{ type: 'text' as const, text: { key: 'q' } }] },
        ],
        currentNodeId: 'menu',
        answers: {},
        visited: ['menu'],
        typed: 0,
        ratings: {},
      };
      const turns: ChatTurnRecord[] = [];
      const { source } = sourceOf({ conversation, welcome: true });
      mount({ tenant: menuTenant, facts: {}, conversation: source, onTurn: (turn) => void turns.push(turn) });
      await act(async () => {});
      expect(bot().state!.conversationId).toBe('stored');
      expect(bot().state!.messages.map((m) => m.id)[0]).toBe('turn:stored:1');
      expect(turns.map((turn) => [turn.conversationId, turn.seq])).toEqual([['stored', 3]]);
    });

    it('a failed or unrestorable open is logged, its copy dropped, and nothing started', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const failed = sourceOf(new Error('read failed'));
      const one = mount({ tenant: menuTenant, facts: {}, conversation: failed.source });
      await act(async () => {});
      expect(bot().opening).toBe(false);
      expect(bot().state!.status).toBe('idle');
      expect(failed.kept).toEqual([null]);
      one.unmount();
      await act(() => resetChatbotStore());

      const other = sourceOf({ snapshot: { version: 999 } as unknown as ChatEngineSnapshot });
      mount({ tenant: menuTenant, facts: {}, conversation: other.source });
      await act(async () => {});
      expect(bot().state!.status).toBe('idle');
      expect(other.kept).toEqual([null]);
      expect(errors).toHaveBeenCalledTimes(2);
      errors.mockRestore();
    });

    it('without a source: never opening, nothing kept', () => {
      mount({ tenant: menuTenant, facts: {} });
      expect(bot().opening).toBe(false);
    });
  });

  it('translates tenant texts with the live params (tree params win); new params never restart', async () => {
    getI18nInstance().addResourceBundle('en', 'liveChat', {
      min: 'Minimum {{minimum}}',
      ship: 'To {{countries, list}} by {{carrier}}',
    });
    const live: ChatTenant = { ...tenant, namespace: 'liveChat' };
    const view = mount({ tenant: live, facts: {}, params: { minimum: '€30', carrier: 'DHL' } });
    const rerender = ({ params }: { params: ChatTextParams }) =>
      view.rerender({ tenant: live, facts: {}, params });
    await act(() => bot().engine!.start());
    const conversation = bot().state!.conversationId;
    const messages = bot().state!.messages;
    expect(bot().translate({ key: 'min' })).toBe('Minimum €30');
    expect(
      bot().translate({ key: 'ship', params: { countries: ['France', 'Korea'], carrier: 'UPS' } })
    ).toBe('To France and Korea by UPS');

    rerender({ params: { minimum: '€40', carrier: 'DHL' } });
    expect(bot().translate({ key: 'min' })).toBe('Minimum €40');
    expect(bot().state!.conversationId).toBe(conversation);
    expect(bot().state!.messages).toBe(messages);
  });
});

