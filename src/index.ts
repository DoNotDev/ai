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
  setChatbotOpen,
  setChatbotRuntime,
  useChatbot,
  useChatbotStore,
} from './chatbot/useChatbot';
export type {
  ChatbotRuntimeState,
  ChatbotStoreState,
} from './chatbot/useChatbot';
export {
  getChatbotHostHook,
  hasChatbotHost,
  registerChatbotHost,
} from './chatbot/host';
export type { ChatbotHost, UseChatbotHost } from './chatbot/host';
