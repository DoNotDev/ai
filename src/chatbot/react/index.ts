// packages/features/ai/src/chatbot/react/index.ts

/**
 * @fileoverview Chatbot widget entry (`@donotdev/ai/chatbot/react`)
 * @description Web side of the bot: `ChatBot` (the app's bot from `appConfig.ai.chatbot`: it
 * feeds the headless store and renders the panel; mounted by the framework through
 * `ChatBotMount`), the shell interface (open state, dock, i18n), the widget's public types and
 * helpers. No AI SDK. The SSOT hook `useChatbot` and `registerChatbotHost` are in `@donotdev/ai`.
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

export { ChatBot } from './ChatBot';
export type { ChatBotProps } from './ChatBot';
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
  ChatStepRenderer,
  ChatTeaser,
} from './types';
export { transcriptFileName } from './helpers';
export { useDictation } from './useSpeech';
export type {
  DictationStatus,
  UseDictationReturn,
} from './useSpeech';
export { useChatbotUserId } from './visitor';
