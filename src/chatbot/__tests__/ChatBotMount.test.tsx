// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/__tests__/ChatBotMount.test.tsx
// Nothing of the bot while the page loads (neither in the server HTML nor requested); then its
// code, then a launcher that works at its first press.

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext, FEATURE_STATUS, useOverlayStore } from '@donotdev/core';
import type { AppConfig, ListResult } from '@donotdev/core';

const loaded = vi.hoisted(() => ({
  bot: vi.fn(),
  window: vi.fn(),
  /** The callbacks the mounted bot got from the launcher. */
  props: null as import('../react/ChatBot').ChatBotProps | null,
}));

vi.mock('../react/ChatBot', () => {
  loaded.bot();
  return {
    ChatBot: (props: import('../react/ChatBot').ChatBotProps) => {
      loaded.props = props;
      return <span data-testid="bot-runtime">bot</span>;
    },
  };
});
vi.mock('../react/ChatWindow', () => {
  loaded.window();
  return { ChatWindow: () => null };
});

import { registerChatbotLauncher } from '../host';
import { ChatBotMount } from '../ChatBotMount';
import { useChatbotStore } from '../store/store';

// Module factories run once per file: the tests that assert "not loaded yet" come first; later
// tests only check what mounts.
const LAUNCHER = '[data-chatbot-launcher]';

const LIST: ListResult = {
  contextId: 'ctx-1',
  capabilities: [],
  welcome: { text: 'Hello' },
  typing: true,
  settings: { invalidAnswerLimit: 3, textMax: 300, historyItemsMax: 3, historyTextMax: 100, formats: {} },
};

const withBot = (children: ReactNode, chatbot: AppConfig['ai'] = { chatbot: { bot: 'shop' } }) => (
  <AppConfigContext.Provider value={{ ai: chatbot }}>{children}</AppConfigContext.Provider>
);
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

beforeEach(() => {
  registerChatbotLauncher({
    label: 'shop:chat.launcher',
    avatar: ({ placement, speaking }) => (
      <svg data-avatar={placement} data-speaking={speaking} className="idle-motion" />
    ),
  });
  useChatbotStore.setState({ busy: false, reloading: false, list: null, status: FEATURE_STATUS.INITIALIZING });
  loaded.props = null;
});

afterEach(() => {
  cleanup();
  act(() => useOverlayStore.getState().closeAll());
  vi.restoreAllMocks();
});

/** The bot rendered on a loaded page: its launcher is there. */
async function renderBot() {
  const view = render(withBot(<ChatBotMount />));
  await waitFor(() => expect(document.querySelector(LAUNCHER)).not.toBeNull(), { timeout: 5000 });
  return view;
}

describe('ChatBotMount: nothing of the bot while the page loads', () => {
  it('the server HTML holds nothing of it; the page hydrates without a mismatch', async () => {
    const html = renderToString(withBot(<ChatBotMount />));
    expect(html).toBe('');
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    const host = document.createElement('div');
    document.body.append(host);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(host, withBot(<ChatBotMount />));
    });
    expect(error).not.toHaveBeenCalled();
    act(() => root?.unmount());
    host.remove();
  });

  it('renders nothing without ai.chatbot or with ui none', () => {
    expect(renderToString(<AppConfigContext.Provider value={{}}><ChatBotMount /></AppConfigContext.Provider>)).toBe('');
    expect(renderToString(withBot(<ChatBotMount />, { chatbot: { bot: 'shop', ui: 'none' } }))).toBe('');
  });

  it("nothing loads before the page's load event; after it the bot runs and its launcher shows, the window's code in", async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    const view = render(withBot(<ChatBotMount />));
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(loaded.bot).not.toHaveBeenCalled();
    expect(loaded.window).not.toHaveBeenCalled();
    act(() => void window.dispatchEvent(new Event('load')));
    await waitFor(() => expect(document.querySelector(LAUNCHER)).not.toBeNull(), { timeout: 5000 });
    const button = document.querySelector(LAUNCHER);
    expect(button?.getAttribute('aria-label')).toBeTruthy();
    expect(button?.querySelector('[data-avatar=launcher]')?.getAttribute('data-speaking')).toBe('false');
    expect(loaded.bot).toHaveBeenCalledTimes(1);
    expect(loaded.window).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
  });
});

describe('ChatBotMount: the launcher works as soon as it shows', () => {
  it('a press opens the placeholder panel in the same render, the typing dots in it', async () => {
    await renderBot();
    fireEvent.click(document.querySelector(LAUNCHER) as Element);
    expect(document.querySelector(LAUNCHER)).toBeNull();
    const shell = document.querySelector('.dndev-chatbot-panel');
    expect(shell?.getAttribute('aria-busy')).toBe('true');
    // owner rule 2026-12-10: the typing dots where the window draws them, nothing else in the log
    expect(shell?.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect(shell?.querySelector('article')).toBeNull();
    // The real panel announces itself: the placeholder leaves.
    act(() => loaded.props?.onPanelMounted(true));
    expect(document.querySelector('.dndev-chatbot-panel')).toBeNull();
  });

  it('openChat() from the page loads the bot at once, without waiting for the page', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    const view = render(withBot(<ChatBotMount />));
    act(() => useOverlayStore.getState().openChat());
    await settle();
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
  });

  it('headless: no launcher, the bot loads at once', async () => {
    const view = render(withBot(<ChatBotMount />, { chatbot: { bot: 'shop', ui: 'headless' } }));
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
  });

  it('the launcher: speaking while the bot answers, disabled with dots while a user change reloads, a teaser', async () => {
    const onOpen = vi.fn();
    await renderBot();
    const button = document.querySelector<HTMLButtonElement>(LAUNCHER);
    const speaking = () => document.querySelector('[data-avatar=launcher]')?.getAttribute('data-speaking');
    expect(speaking()).toBe('false');
    // the first list, read in the background: the launcher is at rest
    act(() => useChatbotStore.setState({ busy: true, list: null }));
    expect(speaking()).toBe('false');
    expect(button?.disabled).toBe(false);
    // the bot answers: the avatar speaks, the launcher stays usable
    act(() => useChatbotStore.setState({ busy: true, list: LIST }));
    expect(speaking()).toBe('true');
    expect(button?.disabled).toBe(false);
    expect(button?.getAttribute('aria-busy')).toBeNull();
    // a user change reloads the visitor's bot: disabled, busy dots, no speaking
    act(() => useChatbotStore.setState({ busy: true, reloading: true }));
    expect(speaking()).toBe('false');
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute('aria-busy')).toBe('true');
    act(() => useChatbotStore.setState({ busy: false, reloading: false }));
    act(() => loaded.props?.onTeaser({ text: 'Need help?', onOpen, onDismiss: () => {} }));
    fireEvent.click(document.body.querySelector('button[aria-controls]:not([data-chatbot-launcher])') as Element);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("the server's list cannot be read for this visitor: the panel stays open (the window says so), the launcher stays", async () => {
    render(withBot(<ChatBotMount />));
    act(() => useOverlayStore.getState().openChat());
    await settle();
    act(() => useChatbotStore.setState({ status: FEATURE_STATUS.ERROR }));
    expect(useOverlayStore.getState().isChatOpen).toBe(true);
    act(() => useOverlayStore.getState().closeChat());
    expect(document.querySelector(LAUNCHER)).not.toBeNull();
  });
});
