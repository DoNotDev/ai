'use client';
// packages/features/ai/src/chatbot/runtime.ts

/**
 * @fileoverview The bot's runtime registry (what the page bundle knows of the store)
 * @description The headless store, its steps and its selectors are a separate chunk, loaded with
 * the bot (once the page is done loading, or at once for `ui: 'headless'`). Everything in the page bundle
 * (the launcher, `useChatbot`) reads the store through this light module instead of importing it:
 * the store registers itself here when its module loads (`registerChatbotRuntime`, last line of
 * `store/store.ts`), and `useChatbotRuntime` re-renders its readers then. Before that the reader
 * gets `null` and answers with the bot's rest state; the server render and the hydration pass
 * always see `null`, so both match. Type imports only: nothing of the store's code is pulled in.
 *
 * A subtree may read another store instead (`ChatbotRuntimeProvider`, decision
 * `2026-12-13-ai-admin-console` D19): the admin console's test pane runs the real panel on its own
 * store (`createChatbotStore`), and every reader under it (`useChatbot`, so the panel and its
 * messages) reads that one; the page's bot and its readers elsewhere are untouched.
 *
 * @version 0.2.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { createContext, useContext, useSyncExternalStore } from 'react';

import type { ChatbotAPI } from '@donotdev/core';

import type { ChatbotActions, ChatbotState, ChatbotStore } from './store/types';

/** The store's state and actions. */
export type ChatbotSnapshot = ChatbotState & ChatbotActions;

/** The API keys that are read from the store (the window's are the shell's). */
export type ChatbotStateKey = Exclude<
  keyof ChatbotAPI,
  'isOpen' | 'open' | 'close' | 'toggle'
>;

/** The loaded bot: its store and the one function mapping its state to an API key. */
export interface ChatbotRuntime {
  store: ChatbotStore;
  select(state: ChatbotSnapshot, key: ChatbotStateKey): unknown;
}

let current: ChatbotRuntime | null = null;

const ChatbotRuntimeContext = createContext<ChatbotRuntime | null>(null);

/**
 * Gives the readers below it (`useChatbot`, the panel) another bot runtime than the page's: a
 * store of `createChatbotStore` as `chatbotRuntimeOf(store)` (`@donotdev/ai/chatbot`). Under it,
 * `useChatbot` reads that store whether or not the app configures a bot; its window keys
 * (`isOpen`, `open`, `close`, `toggle`) stay the shell's. Outside any provider, readers read the
 * page's registered bot. Keep the value stable (one runtime per store).
 *
 * @example
 * ```tsx
 * const [runtime] = useState(() => chatbotRuntimeOf(createChatbotStore()));
 * <ChatbotRuntimeProvider value={runtime}>
 *   <ChatPanel frame="inline" />
 * </ChatbotRuntimeProvider>
 * ```
 */
export const ChatbotRuntimeProvider = ChatbotRuntimeContext.Provider;

/**
 * The runtime a provider above gives, or null: the page's registered bot is read.
 *
 * @returns The provided runtime, or null
 */
export function useProvidedChatbotRuntime(): ChatbotRuntime | null {
  return useContext(ChatbotRuntimeContext);
}
const loadListeners = new Set<() => void>();

/**
 * The store's module registers itself once it is evaluated; every reader re-renders.
 *
 * @param runtime - The loaded store and its selector
 */
export function registerChatbotRuntime(runtime: ChatbotRuntime): void {
  current = runtime;
  for (const listener of loadListeners) listener();
}

/** Follows the registry, then the store itself once it is loaded. */
function subscribe(onChange: () => void): () => void {
  let unsubscribeStore = current?.store.subscribe(onChange);
  const onLoad = () => {
    unsubscribeStore?.();
    unsubscribeStore = current?.store.subscribe(onChange);
    onChange();
  };
  loadListeners.add(onLoad);
  return () => {
    loadListeners.delete(onLoad);
    unsubscribeStore?.();
  };
}

/**
 * Reads the bot: the runtime a `ChatbotRuntimeProvider` above gives, else the page's loaded bot,
 * re-rendering on its changes (and on the page bot's load). For the page's bot, `read` gets `null`
 * until the store's chunk is in (and on the server): it returns the rest value then. It must
 * return stable values (primitives, or references the store keeps).
 *
 * @param read - Picks a value of the runtime, or the rest value for `null`
 * @returns The value
 */
export function useChatbotRuntime<T>(
  read: (runtime: ChatbotRuntime | null) => T
): T {
  const provided = useContext(ChatbotRuntimeContext);
  return useSyncExternalStore(
    provided ? provided.store.subscribe : subscribe,
    () => read(provided ?? current),
    () => read(provided)
  );
}
