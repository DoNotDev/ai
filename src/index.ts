// packages/features/ai/src/index.ts

// The chatbot's SSOT hook (headless: selectors over the store singleton, the useAuth pattern) and
// the app's host registration. Light on purpose (no widget): `@donotdev/ui` imports this entry for
// `useChatbotSafe`.
export { useChatbot } from './chatbot/useChatbot';
// Another bot for a subtree (`useChatbot` under it reads that store: the admin's test pane).
export { ChatbotRuntimeProvider } from './chatbot/runtime';
export type { ChatbotRuntime } from './chatbot/runtime';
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
// The framework's mount (the bot's chunk loaded after the page, then its launcher).
export { ChatBotMount } from './chatbot/ChatBotMount';
// A stored conversation drawn as the visitor saw it (admin screens), its own chunk.
export { ChatTranscript } from './chatbot/LazyChatTranscript';
export type { ChatTranscriptProps } from './chatbot/react/ChatTranscript';
export type { AnswerCard, CardOf, TranscriptEntry, TranscriptTurn } from './chatbot/store/answers';
