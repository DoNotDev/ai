'use client';
// packages/features/ai/src/chatbot/useChatbot.ts

/**
 * @fileoverview useChatbot (SSOT hook)
 * @description The bot's API one key at a time (`ChatbotAPI`, `@donotdev/core`), the `useAuth`
 * pattern: selectors over the headless store singleton (`useChatbotStore`), read through the
 * runtime registry (`runtime.ts`): the store is a separate chunk loaded with the bot, so this hook
 * (in the page bundle) answers with the bot's rest state until then. The single entry point
 * of every chat UI (owner rule 2026-12-10): `messages` is the conversation as complete messages
 * (each bot turn whole: text, titled buttons, content, its live step, summary or buttons on offer)
 * and `loading` the one loading state while the next one is not ready, both built by the store
 * (`view`); then the actions. Nothing is decided here. The window's open state is the shell's (the
 * overlay store's `isChatOpen`); the framework's `ChatBot` tells the store when it opens and
 * closes. Without `appConfig.ai.chatbot` (or with `ui: 'none'`) every key is its degraded value
 * (`DEGRADED_CHATBOT_API`). One bot per app; under a `ChatbotRuntimeProvider` (the admin's test
 * pane) the hook reads the provided store instead, configured or not.
 *
 * @version 0.6.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import { DEGRADED_CHATBOT_API, FEATURE_STATUS, useAIConfig } from '@donotdev/core';
import type { ChatbotAPI } from '@donotdev/core';

import { useChatbotRuntime, useProvidedChatbotRuntime } from './runtime';
import type { ChatbotStateKey } from './runtime';
import { useChatShell } from './react/shell';
import type { ChatShell } from './react/shell';

/**
 * The bot's API before its store is loaded (the store's chunk comes with the bot, after the page): the
 * store's own state at rest (`initializing`, the typing dots, no message), actions that do
 * nothing (the store ignores them until the server's list is read).
 */
const REST_CHATBOT_API: ChatbotAPI = {
  ...DEGRADED_CHATBOT_API,
  status: FEATURE_STATUS.INITIALIZING,
  loading: true,
};

type WindowKey = 'isOpen' | 'open' | 'close' | 'toggle';

/** Window actions per shell (stable references). */
const windowActions = new WeakMap<
  ChatShell,
  Pick<ChatbotAPI, 'open' | 'close' | 'toggle'>
>();

/** Latest open state per shell, read by `toggle`. */
const lastOpen = new WeakMap<ChatShell, boolean>();

function windowActionsOf(
  shell: ChatShell
): Pick<ChatbotAPI, 'open' | 'close' | 'toggle'> {
  const cached = windowActions.get(shell);
  if (cached) return cached;
  const actions = {
    open: () => shell.setOpen(true),
    close: () => shell.setOpen(false),
    toggle: () => shell.setOpen(!(lastOpen.get(shell) ?? false)),
  };
  windowActions.set(shell, actions);
  return actions;
}

const isWindowKey = (key: keyof ChatbotAPI): key is WindowKey =>
  key === 'isOpen' || key === 'open' || key === 'close' || key === 'toggle';

/**
 * The bot's API, one key at a time (framework pattern, like `useAuth(key)`): the conversation as
 * complete messages (`messages`), one `loading`, the typing state (`canType`, `textMax`,
 * `limitReached`), `ratings`, `status`…, and the actions (`open`, `close`, `toggle`, `send`,
 * `choose`, `edit`, `cancel`, `restart`, `rate`). A UI draws `messages` whole, and the typing dots
 * while `loading` (owner rule 2026-12-10). Headless: a custom UI renders from it
 * (`appConfig.ai.chatbot.ui: 'headless'` keeps the bot running without the framework window).
 * Without `appConfig.ai.chatbot` (or `ui: 'none'`) every key is the degraded value
 * (`DEGRADED_CHATBOT_API`). Under a `ChatbotRuntimeProvider`, the provided store's keys (the
 * window's stay the shell's). Actions are stable references.
 *
 * @param key - API key
 * @returns Its value
 *
 * @example
 * ```tsx
 * const messages = useChatbot('messages');
 * const loading = useChatbot('loading');
 * const choose = useChatbot('choose');
 * const last = messages.at(-1);
 * {last?.actions?.map((action) => (
 *   <Button onClick={() => choose({ kind: 'action', action })}>{action.title}</Button>
 * ))}
 * ```
 */
export function useChatbot<K extends keyof ChatbotAPI>(key: K): ChatbotAPI[K] {
  const chatbot = useAIConfig()?.chatbot;
  // a provided runtime (the admin's test pane) is explicit: it runs whatever the app's config
  const configured =
    useProvidedChatbotRuntime() !== null || (chatbot !== undefined && chatbot.ui !== 'none');
  const shell = useChatShell();
  const isOpen = shell.useOpen();
  lastOpen.set(shell, isOpen);
  const value = useChatbotRuntime((runtime) =>
    isWindowKey(key)
      ? null
      : runtime
        ? runtime.select(runtime.store.getState(), key as ChatbotStateKey)
        : REST_CHATBOT_API[key]
  );

  if (!configured) return DEGRADED_CHATBOT_API[key];
  if (key === 'isOpen') return isOpen as ChatbotAPI[K];
  if (isWindowKey(key)) return windowActionsOf(shell)[key as 'open'] as ChatbotAPI[K];
  // why: `select` returns the value of `key` in ChatbotAPI (one case per key)
  return value as ChatbotAPI[K];
}
