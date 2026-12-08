// packages/features/ai/src/index.ts

// Decision-tree bot: SSOT hook (headless), its store and the app's host registration.
// Light on purpose (no widget, no engine runtime): `@donotdev/ui` imports this entry for `useChatbotSafe`.
export {
  chatbotStatusOf,
  setChatbot,
  useChatbot,
  useChatbotStore,
} from './chatbot/useChatbot';
export type {
  ChatbotRuntimeState,
  ChatbotStoreState,
  ChatLauncherTeaser,
} from './chatbot/useChatbot';
export {
  getChatbotHostHook,
  getChatbotLauncher,
  hasChatbotHost,
  registerChatbotHost,
  registerChatbotLauncher,
} from './chatbot/host';
export type {
  ChatbotHost,
  ChatHostParams,
  ChatbotLauncherOptions,
  UseChatbotHost,
} from './chatbot/host';
// The framework's mount (launcher in the server HTML, the bot's chunk loaded on intent).
export { ChatBotMount } from './chatbot/ChatBotMount';
