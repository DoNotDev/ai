// packages/features/ai/src/chatbot/index.ts

/**
 * @fileoverview Chatbot entry (`@donotdev/ai/chatbot`)
 * @description The headless chatbot store (`useChatbotStore`: the conversation, steps from a
 * capability's schema; `createChatbotStore` builds independent ones, `chatbotRuntimeOf` gives
 * one to `ChatbotRuntimeProvider`) and the callable transport of the `ai` function, which the capability
 * screens of `@donotdev/ui` use too. No React, no AI SDK: the web widget is
 * `@donotdev/ai/chatbot/react`, the SSOT hook `useChatbot` is in `@donotdev/ai`. The chat API
 * types (`ChatbotAPI`, `ChatMessage`...) come from `@donotdev/core`.
 *
 * @version 0.5.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

// The headless store (the useAuth pattern: `useChatbot(key)` in `@donotdev/ai` reads it): the
// page's bot, and the factory of independent stores (an admin's test pane, read through
// `ChatbotRuntimeProvider`)
export { useChatbotStore } from './store/store';
export { chatbotRuntimeOf, createChatbotStore } from './store/createStore';
export type { ChatbotStoreOptions } from './store/createStore';
export { checkAnswer, stepsFromSchema } from './store/steps';
export { createCallableTransport } from './store/transport';
export { CHAT_CONTACT } from './store/types';
export type {
  BrowserHandler,
  ChatAnswerCheck,
  ChatbotActions,
  ChatbotState,
  ChatbotStore,
  ChatbotStoreDeps,
  ChatbotTransport,
  ChatFlow,
  ChatHint,
} from './store/types';
