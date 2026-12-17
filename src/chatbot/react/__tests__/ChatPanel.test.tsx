// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatPanel.test.tsx
// One panel, two frames (decision 2026-12-13-ai-admin-console D19): `useChatbot` reads the store a
// `ChatbotRuntimeProvider` gives (else the page's bot); the panel runs inline on such a store,
// with no close and no dialog, without touching the page's bot or the browser's storage; the
// same panel in the window's sheet keeps its dialog title and close button.

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListResult, RouteRequest } from '@donotdev/core';

// Pacing has its own tests (helpers, store): here every message shows at once.
vi.mock('../helpers', async (original) => ({
  ...(await original<typeof import('../helpers')>()),
  getPaceDelay: () => 0,
}));

import { registerChatbotHost, registerChatbotLauncher } from '../../host';
import { ChatbotRuntimeProvider } from '../../runtime';
import { chatbotRuntimeOf, createChatbotStore } from '../../store/createStore';
import type { ChatbotTransport } from '../../store/types';
import { useChatbot } from '../../useChatbot';
import { ChatWindow } from '../ChatWindow';
import { InlineChatPanel } from '../ChatPanel';

function listOf(contextId: string): ListResult {
  return {
    contextId,
    capabilities: [],
    welcome: { text: 'Hello tester', actions: [] },
    typing: true,
    settings: { invalidAnswerLimit: 3, textMax: 300, historyItemsMax: 3, historyTextMax: 100, formats: {} },
  };
}

let routes: RouteRequest[] = [];

/** A store of its own, configured on a fake server, as the admin's test pane builds it. */
function testRuntime() {
  const transport: ChatbotTransport = {
    list: async (request) => listOf(request.contextId ?? 'test-ctx'),
    route: async (request) => {
      routes.push(request);
      return { outcome: 'offtopic', text: 'Not understood', actions: [], typing: true };
    },
    call: async () => ({ resultType: 'complete', structuredContent: {} }),
    upload: async () => undefined,
  };
  const store = createChatbotStore();
  store.getState().configure({
    transport,
    language: () => 'en',
    context: () => ({ page: '/admin' }),
    browser: () => undefined,
  });
  return chatbotRuntimeOf(store);
}

function ConversationId() {
  return <output>{useChatbot('conversationId') ?? 'none'}</output>;
}

const logText = () => document.querySelector('[role=log]')?.textContent ?? '';

beforeEach(() => {
  routes = [];
  window.localStorage.clear();
  registerChatbotLauncher({ label: 'l', avatar: () => null });
  registerChatbotHost(() => ({ widget: { title: 'shop:chat.title', dictation: false } }));
});

afterEach(cleanup);

describe('ChatbotRuntimeProvider', () => {
  it('routes useChatbot to the provided store, the page bot outside it, with no app bot configured', async () => {
    const runtime = testRuntime();
    await act(() => runtime.store.getState().open());
    const view = render(
      <>
        <ChatbotRuntimeProvider value={runtime}>
          <ConversationId />
        </ChatbotRuntimeProvider>
        <ConversationId />
      </>
    );
    const [inside, outside] = [...view.container.querySelectorAll('output')].map((o) => o.textContent);
    expect(inside).toBe('test-ctx');
    // outside: no `appConfig.ai.chatbot` here, the degraded value
    expect(outside).toBe('none');
  });
});

describe('ChatPanel', () => {
  it('inline: the panel on its own store, a plain heading and no close, typing reaches that store only', async () => {
    const runtime = testRuntime();
    render(
      <ChatbotRuntimeProvider value={runtime}>
        <InlineChatPanel />
      </ChatbotRuntimeProvider>
    );
    await act(() => runtime.store.getState().open());
    await waitFor(() => expect(logText()).toContain('Hello tester'));
    expect(document.querySelector('[role=dialog]')).toBeNull();
    // the title is the host's `ns:key`, translated as before the split (i18next renders a missing
    // `shop:chat.title` as its key, `chat.title`)
    expect(document.querySelector('.dndev-chatbot-panel h2')?.textContent).toBe('chat.title');
    expect(document.querySelector('button[aria-label="chatbot.close"]')).toBeNull();

    const field = document.querySelector<HTMLTextAreaElement>('.dndev-chatbot-panel textarea');
    await waitFor(() => expect(field?.disabled).toBe(false));
    await act(async () => {
      fireEvent.change(field!, { target: { value: 'where is my order' } });
      field!.value = 'where is my order';
      fireEvent.keyDown(field!, { key: 'Enter' });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() => expect(logText()).toContain('Not understood'));
    expect(routes.map((r) => r.text)).toEqual(['where is my order']);
    // nothing of it in the browser's storage (the page bot's key included)
    expect(window.localStorage.length).toBe(0);
  });

  it('in the window: the same panel in a dialog, with its title and close button', async () => {
    const runtime = testRuntime();
    const onOpenChange = vi.fn();
    render(
      <ChatbotRuntimeProvider value={runtime}>
        <ChatWindow
          open
          panelId="panel"
          onOpenChange={onOpenChange}
          onMounted={() => undefined}
          title="shop:chat.title"
          avatar={() => null}
          dictation={false}
          transcript={false}
        />
      </ChatbotRuntimeProvider>
    );
    await act(() => runtime.store.getState().open());
    await waitFor(() => expect(logText()).toContain('Hello tester'));
    const dialog = document.querySelector('[role=dialog]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('chat.title');
    const close = dialog?.querySelector<HTMLButtonElement>('button[aria-label="chatbot.close"]');
    expect(close).not.toBeNull();
    fireEvent.click(close!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

// The panel's state is the store's (owner 2026-12-15): a remounted panel loses nothing.
describe('ChatPanel state in the store', () => {
  const inline = (runtime: ReturnType<typeof testRuntime>) =>
    render(
      <ChatbotRuntimeProvider value={runtime}>
        <InlineChatPanel />
      </ChatbotRuntimeProvider>
    );

  it("the scroll-to-bottom count starts after the store's last message seen", async () => {
    const runtime = testRuntime();
    await act(() => runtime.store.getState().open());
    inline(runtime);
    await waitFor(() => expect(logText()).toContain('Hello tester'));
    const welcome = runtime.store.getState().messages[0]!;
    // seen at the bottom: the panel wrote it to the store
    await waitFor(() => expect(runtime.store.getState().seen).toBe(welcome.id));
    // the visitor scrolls up
    const log = document.querySelector<HTMLElement>('[role=log]')!;
    let top = 900;
    Object.defineProperty(log, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(log, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(log, 'scrollTop', { get: () => top, set: (value: number) => (top = value), configurable: true });
    fireEvent.scroll(log);
    top = 0;
    fireEvent.scroll(log);
    // a bot message out of view counts on the button
    await act(async () => {
      runtime.store.setState((s) => ({
        messages: [...s.messages, { id: 'later', actor: 'bot', at: new Date().toISOString(), text: 'Later' }],
      }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const down = () => document.querySelector('button[aria-label^="chatbot.scrollDown"]');
    await waitFor(() => expect(down()?.getAttribute('aria-label')).toContain('('));
    // seen elsewhere (the store's): nothing new on the button
    act(() => runtime.store.getState().see('later'));
    await waitFor(() => expect(down()?.getAttribute('aria-label')).not.toContain('('));
  });

  it('dictation: the device is checked once per language, whatever the remounts', async () => {
    const scope = globalThis as { SpeechRecognition?: unknown };
    const available = vi.fn(() => Promise.resolve('available'));
    const started = vi.fn();
    scope.SpeechRecognition = class {
      static available = available;
      onend: (() => void) | null = null;
      start() {
        started();
      }
      stop() {
        this.onend?.();
      }
    };
    registerChatbotHost(() => ({ widget: { title: 'shop:chat.title', dictation: true } }));
    try {
      const runtime = testRuntime();
      await act(() => runtime.store.getState().open());
      const mic = () => document.querySelector<HTMLButtonElement>('button[aria-label="chatbot.dictation.start"]');
      const stop = () => document.querySelector<HTMLButtonElement>('button[aria-label="chatbot.dictation.stop"]');
      const listenOnce = async () => {
        await waitFor(() => expect(mic()?.disabled).toBe(false));
        await act(async () => {
          fireEvent.click(mic()!);
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        await waitFor(() => expect(stop()).not.toBeNull());
        act(() => fireEvent.click(stop()!));
      };
      const first = inline(runtime);
      await listenOnce();
      first.unmount();
      inline(runtime);
      // the remounted panel knows the device: it listens with no second check
      await listenOnce();
      expect(started).toHaveBeenCalledTimes(2);
      expect(available).toHaveBeenCalledOnce();
    } finally {
      delete scope.SpeechRecognition;
    }
  });
});
