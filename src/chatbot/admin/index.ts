// packages/features/ai/src/chatbot/admin/index.ts

/**
 * @fileoverview Chatbot admin entry (`@donotdev/ai/chatbot/admin`)
 * @description The bot's admin side for `appConfig.ai.chatbot`: the components
 * (`ChatConversations`, `ChatStats`; an app page renders them through the `@donotdev/templates`
 * chatbot templates) and the bot's storage calls (CRUD on its entities, admins): documents for
 * the editor, turns for the figures. The visual editor is `@donotdev/ai/chatbot/editor` (React
 * Flow, kept out of this entry). Client only.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

export {
  CHAT_CONVERSATION_QUERY,
  ChatConversations,
  describeChatTurn,
} from './ChatConversations';
export type { ChatConversationsProps } from './ChatConversations';
export { ChatKnowledge } from './ChatKnowledge';
export { ChatPeriodPicker, ChatStats } from './ChatStats';
export type { ChatStatsProps } from './ChatStats';
export { ChatbotNotConfigured } from './ChatbotNotConfigured';
export {
  CHAT_ADMIN_PERIOD_DAYS,
  CHAT_SHORT_ID_LENGTH,
  chatPeriodStart,
  shortConversationId,
  useChatbotAdminConfig,
  useChatConversations,
  useChatTurns,
} from './turns';
export type { ChatAdminPeriodDays } from './turns';
export {
  CHAT_ADMIN_MAX_TURNS,
  loadChatDraft,
  loadPublishedChatDocument,
  publishChatDocument,
  readChatKnowledge,
  readChatTurns,
  refreshChatKnowledge,
  saveChatDraft,
} from '../storage';
