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

export { ChatBot } from './ChatBot';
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
  ChatTeaser,
  ChatWidgetProps,
} from './types';
export { useChatTreeTenant } from './useChatTreeTenant';
export { transcriptFileName } from './helpers';
export type { ChatTextParams } from './helpers';
export { useDictation } from './useSpeech';
export type {
  DictationStatus,
  UseDictationReturn,
} from './useSpeech';
export type {
  ChatbotEngineConfig,
  ChatConversationSource,
  ChatResume,
} from './botRuntime';
export { useChatbotVisitor } from './visitor';
export type { ChatbotVisitor } from './visitor';
