// packages/features/ai/src/chatbot/index.ts

/**
 * @fileoverview Chatbot entry (`@donotdev/ai/chatbot`)
 * @description Headless decision-tree chatbot engine and the bot's pure parts: host contract
 * checks, audience cut (role x tier) and releases, batched turn queue, typed-text router,
 * analytics. No React, no AI SDK, no storage: the web widget is `@donotdev/ai/chatbot/react`, the
 * SSOT hook `useChatbot` is in `@donotdev/ai`, the admin's CRUD storage calls in
 * `@donotdev/ai/chatbot/admin`. Tree, node, output, turn-record, contract, release and API types
 * come from `@donotdev/core`.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

export { evaluateCondition } from './conditions';
export { CHAT_RECOVERY_NODES, createChatEngine } from './engine';
export { mergeTenant } from './tenant';
export type {
  ChatActionContext,
  ChatActionHandler,
  ChatEngine,
  ChatEngineConfig,
  ChatCsatStage,
  ChatEngineSnapshot,
  ChatEngineState,
  ChatResolver,
  ChatResolverInput,
  ChatResolverResult,
  ChatRouter,
  ChatRouterCandidate,
  ChatRouterInput,
  ChatRouterResult,
} from './types';
export { CHAT_SNAPSHOT_VERSION } from './types';
export {
  summarizeChatStepsByVersion,
  summarizeChatTurns,
} from './summarizeTurns';
export type {
  ChatTurnInput,
  ChatTurnsSummary,
  ChatTurnsSummaryOptions,
  ChatUnmatchedText,
  ChatVersionedStepCount,
  ChatVersionedTurnInput,
} from './summarizeTurns';
export {
  chatConversationsFromTurns,
  summarizeChatConversations,
} from './summarizeConversations';
export type {
  ChatConversationsSummary,
  ChatConversationsSummaryOptions,
  ChatCsatComment,
  ChatOutcomeBreakdownRow,
  ChatOutcomeCounts,
} from './summarizeConversations';
export { isValidCondition, validateTree, validateTreeIssues } from './validateTree';
export type {
  ChatTreeContractCheck,
  ChatTreeIssue,
  ChatTreeIssueCode,
} from './validateTree';
export {
  CHAT_ENGINE_FACT,
  CHAT_RESERVED_FACTS,
  EMPTY_CHAT_CONTRACT,
  assertChatHost,
  chatHandoffActions,
  findChatHostMismatches,
  validateChatContract,
} from './contract';
export {
  ChatReleaseError,
  buildChatReleases,
  chatAudienceFacts,
  chatAudienceLabel,
  chatbotAudiences,
  chatTreeDocumentFromRelease,
  cutChatContract,
  cutChatMessages,
  cutChatTree,
  reduceChatCondition,
  validateChatAudiences,
} from './audience';
export type { ChatReducedCondition } from './audience';
export {
  CHAT_TURNS_FLUSH_MS,
  CHAT_TURNS_MAX_PER_CALL,
  createChatTurnQueue,
  toChatTurnBatches,
} from './turnQueue';
export type {
  ChatTurnQueue,
  ChatTurnQueueOptions,
  ChatTurnSink,
  ChatTurnStash,
} from './turnQueue';
export {
  buildChatRouteCandidates,
  callChatRoute,
  createChatRouter,
} from './route';
export {
  parseChatRelease,
  parseChatStoredTurn,
  parseChatTreeDocument,
} from './stored';

export {
  chatTextBaseKey,
  chatTenantFromDocument,
  findUnreferencedChatTexts,
  getLookupTextKeys,
  createEmptyChatTreeDocument,
  findDroppedPlaceholders,
  getNodeTextUses,
  getRequiredPlaceholders,
  getTextPlaceholders,
  getTreeTextUses,
  isQuotedChatKey,
  registerChatTreeMessages,
  validateChatTreeDocument,
} from './document';
export type { ChatI18nBundleTarget, ChatTextUse } from './document';
// Contract, release, message and stored-turn types live in @donotdev/core; re-exported for bot code.
export type {
  ChatAudience,
  ChatHostContract,
  ChatMessage,
  ChatRelease,
  ChatStoredConversation,
  ChatStoredTurn,
  ChatTurnRow,
} from '@donotdev/core';
