// packages/features/ai/src/index.ts

// Public API (property-based access - framework pattern)
export { useAI } from './useAI';
export { useAIAuth } from './useAIAuth';
export type { AIAuthState } from './useAIAuth';

// Internal hook (for advanced consumers who want the full object)
export { useAIChat } from './useAIChat';
export type { UseAIChatConfig, UseAIChatReturn } from './useAIChat';

// Cost hook
export { useAICost } from './useAICost';
export type { UseAICostConfig, UseAICostReturn } from './useAICost';

// Components
export { AIChat, AICostBadge } from './components';
export type { AIChatProps, AICostBadgeProps } from './components';

// Cost utilities (for consumers who need custom cost display)
export { calculateCost, formatCost, mergeCosts, EMPTY_COST } from './cost';

// Decision-tree bot: SSOT hook (headless), its store and the app's host registration.
// Light on purpose (no widget, no engine runtime): `@donotdev/ui` imports this entry for `useChatbotSafe`.
export {
  attachChatEngine,
  chatbotStatusOf,
  setChatbotLauncher,
  setChatbotOpen,
  setChatbotRuntime,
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
  ChatbotLauncherOptions,
  UseChatbotHost,
} from './chatbot/host';
// The framework's mount (launcher in the server HTML, the bot's chunk loaded on intent).
export { ChatBotMount } from './chatbot/ChatBotMount';
