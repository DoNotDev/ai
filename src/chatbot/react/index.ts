// packages/features/ai/src/chatbot/react/index.ts

/**
 * @fileoverview Chatbot widget entry (`@donotdev/ai/chatbot/react`)
 * @description Web side of the bot: `ChatBot` (the app's published bot from `appConfig.ai.chatbot`:
 * release through CRUD, contract check, turns, routing; mounted by the framework) and
 * `ChatWidget` (one tenant; the window loads on first open), the shell interface (open state,
 * dock, i18n). No AI SDK. Engine types come from `@donotdev/ai/chatbot`; the SSOT hook
 * `useChatbot` and `registerChatbotHost` from `@donotdev/ai`.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

export { CHAT_TURN_STASH_PREFIX, ChatBot } from './ChatBot';
export { ChatWidget } from './ChatWidget';
export {
  ChatShellProvider,
  donotdevChatShell,
  useChatShell,
} from './shell';
export type {
  ChatShell,
  ChatShellDockProps,
  ChatShellI18n,
  ChatShellTranslation,
} from './shell';
export type {
  ChatAvatar,
  ChatBotWidgetOptions,
  ChatCardRenderer,
  ChatImageUploader,
  ChatTeaser,
  ChatWidgetProps,
} from './types';
export { CHAT_PERSIST_PREFIX, useChatEngine } from './useChatEngine';
export { useChatTreeTenant } from './useChatTreeTenant';
export { transcriptFileName, translateChatText } from './helpers';
export type { ChatTextParams } from './helpers';
export { useDictation } from './useSpeech';
export type {
  DictationStatus,
  UseDictationReturn,
} from './useSpeech';
export type {
  ChatConversationStore,
  UseChatEngineConfig,
  UseChatEngineReturn,
} from './useChatEngine';
export { useChatbotVisitor } from './visitor';
export type { ChatbotVisitor } from './visitor';
