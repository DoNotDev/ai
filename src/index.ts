// packages/features/ai/src/index.ts

// The chatbot's SSOT hook (headless: selectors over the store singleton, the useAuth pattern) and
// the app's host registration. Light on purpose (no widget): `@donotdev/ui` imports this entry for
// `useChatbotSafe`.
export { useChatbot } from './chatbot/useChatbot';
export {
  getChatbotHostHook,
  getChatbotLauncher,
  registerChatbotHost,
  registerChatbotLauncher,
} from './chatbot/host';
export type {
  ChatbotHost,
  ChatbotLauncherOptions,
  UseChatbotHost,
} from './chatbot/host';
export type { ChatHostHandoff } from './chatbot/handoff';
// The framework's mount (launcher in the server HTML, the bot's chunk loaded on intent).
export { ChatBotMount } from './chatbot/ChatBotMount';
