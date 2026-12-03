// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/__tests__/ChatBotMount.test.tsx
// The launcher is in the server HTML and the hydration pass (same output, no pop-in); the bot's
// chunk and the panel's load on intent only.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext, useOverlayStore } from '@donotdev/core';
import type { AppConfig } from '@donotdev/core';

const loaded = vi.hoisted(() => ({ bot: vi.fn(), window: vi.fn() }));

vi.mock('../react/ChatBot', () => {
  loaded.bot();
  return { ChatBot: () => <span data-testid="bot-runtime">bot</span> };
});
vi.mock('../react/ChatWindow', () => {
  loaded.window();
  return { ChatWindow: () => null };
});

import { registerChatbotLauncher } from '../host';
import { ChatBotMount } from '../ChatBotMount';
import { setChatbotLauncher } from '../useChatbot';

// Module factories run once per file: the tests that assert "not loaded yet" come first, then the
// one that triggers the first load (a prefetch); later tests only check what mounts.
const LAUNCHER = '[data-chatbot-launcher]';

const withBot = (children: ReactNode, chatbot: AppConfig['ai'] = { chatbot: { bot: 'shop' } }) => (
  <AppConfigContext.Provider value={{ ai: chatbot }}>{children}</AppConfigContext.Provider>
);
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

beforeEach(() => {
  registerChatbotLauncher({
    label: { key: 'shop:chat.launcher' },
    avatar: ({ placement }) => <svg data-avatar={placement} className="idle-motion" />,
  });
  setChatbotLauncher({ busy: false, teaser: null, entry: null, panelMounted: false });
});

afterEach(() => {
  cleanup();
  act(() => useOverlayStore.getState().closeAll());
  vi.restoreAllMocks();
});

describe('ChatBotMount: the launcher is in the server HTML', () => {
  it('the server render holds the launcher button: position, avatar, accessible name', () => {
    const html = renderToString(withBot(<ChatBotMount />));
    expect(html).toContain('dndev-floating-control');
    expect(html).toContain('data-placement="bottom-end"');
    expect(html).toContain('data-chatbot-launcher');
    expect(html).toContain('<svg data-avatar="launcher" class="idle-motion"');
    expect(html).toMatch(/<button[^>]*aria-label="[^"]+"/);
    expect(html).not.toContain('aria-busy');
  });

  it('the server render loads neither the bot nor the panel', () => {
    renderToString(withBot(<ChatBotMount />));
    expect(loaded.bot).not.toHaveBeenCalled();
    expect(loaded.window).not.toHaveBeenCalled();
  });

  it('hydrates the server HTML without a mismatch, keeping the same button', async () => {
    const html = renderToString(withBot(<ChatBotMount />));
    const host = document.createElement('div');
    document.body.append(host);
    host.innerHTML = html;
    const button = host.querySelector(LAUNCHER);
    expect(button).not.toBeNull();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(host, withBot(<ChatBotMount />));
    });
    expect(error).not.toHaveBeenCalled();
    expect(host.querySelector(LAUNCHER)).toBe(button);
    expect(host.querySelectorAll(LAUNCHER)).toHaveLength(1);
    act(() => root?.unmount());
    host.remove();
  });

  it('renders nothing without ai.chatbot or with ui none', () => {
    expect(renderToString(<AppConfigContext.Provider value={{}}><ChatBotMount /></AppConfigContext.Provider>)).toBe('');
    expect(renderToString(withBot(<ChatBotMount />, { chatbot: { bot: 'shop', ui: 'none' } }))).toBe('');
  });
});

describe('ChatBotMount: the bot loads on intent', () => {
  it('nothing loads while the visitor does nothing', async () => {
    render(withBot(<ChatBotMount />));
    await settle();
    expect(document.querySelector(LAUNCHER)).not.toBeNull();
    expect(loaded.bot).not.toHaveBeenCalled();
    expect(loaded.window).not.toHaveBeenCalled();
  });

  it('pointing at the launcher prefetches the chunks without mounting the bot', async () => {
    const view = render(withBot(<ChatBotMount />));
    fireEvent.pointerEnter(document.querySelector(LAUNCHER) as Element);
    await settle();
    expect(loaded.bot).toHaveBeenCalledTimes(1);
    expect(loaded.window).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId('bot-runtime')).toBeNull();
  });

  it('the first tap opens a sized placeholder panel at once and mounts the bot', async () => {
    const view = render(withBot(<ChatBotMount />));
    fireEvent.click(document.querySelector(LAUNCHER) as Element);
    // Same render pass: the launcher gave way to the placeholder panel (no blank gap).
    expect(document.querySelector(LAUNCHER)).toBeNull();
    const shell = document.querySelector('.dndev-chatbot-panel');
    expect(shell?.getAttribute('aria-busy')).toBe('true');
    await settle();
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
    // The real panel announces itself: the placeholder leaves.
    act(() => setChatbotLauncher({ panelMounted: true }));
    expect(document.querySelector('.dndev-chatbot-panel')).toBeNull();
  });

  it('openChat() from anywhere is an intent too', async () => {
    const view = render(withBot(<ChatBotMount />));
    act(() => useOverlayStore.getState().openChat());
    await settle();
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
  });

  it('preloadAfterMs loads the bot without a tap (a host teaser needs it)', async () => {
    registerChatbotLauncher({ preloadAfterMs: 0 });
    const view = render(withBot(<ChatBotMount />));
    await settle();
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
    expect(document.querySelector(LAUNCHER)).not.toBeNull();
  });

  it('headless: no launcher, the bot loads at once', async () => {
    const view = render(withBot(<ChatBotMount />, { chatbot: { bot: 'shop', ui: 'headless' } }));
    await settle();
    expect(document.querySelector(LAUNCHER)).toBeNull();
    expect(view.queryByTestId('bot-runtime')).not.toBeNull();
  });

  it('the running bot hands busy and a teaser to the launcher', async () => {
    const onOpen = vi.fn();
    render(withBot(<ChatBotMount />));
    act(() => setChatbotLauncher({ busy: true }));
    const button = document.querySelector<HTMLButtonElement>(LAUNCHER);
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute('aria-busy')).toBe('true');
    act(() => setChatbotLauncher({ busy: false, teaser: { text: 'Need help?', onOpen, onDismiss: () => {} } }));
    fireEvent.click(document.body.querySelector('button[aria-controls]:not([data-chatbot-launcher])') as Element);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
