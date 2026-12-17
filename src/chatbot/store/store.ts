// packages/features/ai/src/chatbot/store/store.ts

/**
 * @fileoverview The page's chatbot store (one named singleton)
 * @description The app's bot: one store per page, built by {@link createChatbotStore} (every
 * rule of the store is there), persisted and registered. A guest's conversation is persisted once
 * they acted (`acted`; `dndev-ai-chatbot-v2`) and kept in step across the browser's tabs; a
 * signed-in visitor's lives on the server only (`ListRequest.resume`), nothing of it in the
 * browser. It registers itself as the page's bot runtime when this module loads: the page bundle
 * (launcher, `useChatbot`) reads it through the registry (`runtime.ts`), never by import. A store
 * built elsewhere (the admin console's test pane) is independent of it and never registers.
 *
 * @version 0.3.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { createChatbotStore } from './createStore';
import type { ChatbotStore } from './types';

/**
 * Store name and storage key of the page's bot. `-v3`: the conversation capability holds its
 * arguments (an entity verb's table, 2026-12-14); older stored conversations are dropped.
 */
const CHATBOT_STORE = 'dndev-ai-chatbot-v3';

/**
 * The page's headless chatbot store, the `useAuth` pattern: React reads it through selectors,
 * non-React hosts through `getState` / `subscribe`. The host injects its services once with
 * `configure` (the way `useAuthStore` receives `setAuthService`).
 *
 * @example
 * ```ts
 * useChatbotStore.getState().configure({
 *   transport: createCallableTransport(),
 *   language: () => i18n.language,
 *   context: () => ({ page: location.pathname }),
 *   browser: (name) => (name === 'openCart' ? () => cart.open() : undefined),
 * });
 * await useChatbotStore.getState().open();
 * ```
 */
export const useChatbotStore: ChatbotStore = createChatbotStore({
  persist: CHATBOT_STORE,
  register: true,
});
