// packages/features/ai/src/chatbot/editor/index.ts

/**
 * @fileoverview Chat tree editor entry (`@donotdev/ai/chatbot/editor`)
 * @description Visual editor of a decision tree (admin, client only), built on React Flow
 * (`@xyflow/react`, optional peer: only this entry imports it) and its base stylesheet. Also the
 * editor's pure parts: layout, edits, condition sentences, store (with undo / redo), workshop mode
 * (cards, edits, layout, keys of `ChatTreeWorkshop`). Documents and the audience-level cut are in `@donotdev/ai/chatbot`, the
 * storage calls in `@donotdev/ai/chatbot/admin`.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

export { ChatTreeEditor } from './ChatTreeEditor';
export type {
  ChatTreeEditorProps,
  ChatTreeWorkshopOptions,
} from './ChatTreeEditor';
export type {
  ChatEditorContext,
  ChatEditorOption,
  ChatEditorParam,
} from './context';
export {
  CHAT_EDITOR_HISTORY_MAX,
  chatbotDocumentSource,
  useChatTreeEditorStore,
} from './store';
export type {
  ChatTreeDocumentSource,
  ChatTreeEditorErrorKind,
  ChatTreeEditorState,
} from './store';
export {
  CHAT_EDITOR_ID_PATTERN,
  addChatActionLabel,
  addChatGenerateText,
  addChatChoice,
  addChatNode,
  addChatPromptIntent,
  addChatReply,
  addChatScopeLine,
  findNodeReferences,
  moveChatChoice,
  removeChatChoice,
  removeChatGenerateText,
  removeChatNode,
  removeChatReply,
  removeChatScopeLine,
  removeUnreferencedChatTexts,
  setChatChoice,
  setChatFallback,
  setChatNode,
  setChatScopeCondition,
  setChatText,
  setChatTextCondition,
  setChatWelcome,
  addChatTextWording,
  removeChatTextWording,
} from './edits';
export type {
  ChatNodeDefaults,
  ChatNodeReference,
  ChatTextEditResult,
} from './edits';
export { estimateChatNodeHeight, getNodeLinks, layoutChatTree } from './layout';
export type {
  ChatNodeLink,
  ChatNodePosition,
  ChatTreeLayout,
  ChatTreeLayoutOptions,
} from './layout';
export {
  CHAT_CLAUSE_OPS,
  describeChatCondition,
  fromChatClauses,
  getBuiltinChatFacts,
  isChatClauseComplete,
  toChatClauses,
} from './conditions';
export type {
  ChatClause,
  ChatClauseList,
  ChatClauseOp,
  ChatEditorFact,
  ChatEditorTranslate,
} from './conditions';
export {
  CHAT_WORKSHOP_KINDS,
  CHAT_WORKSHOP_NODE_KINDS,
  addChatWorkshopCard,
  createChatWorkshopRoot,
  estimateChatWorkshopCardHeight,
  freeChatWorkshopId,
  getChatWorkshopCommand,
  getChatWorkshopNeighbour,
  getChatWorkshopTree,
  isChatWorkshopCardToFinish,
  layoutChatWorkshop,
  linkChatWorkshopGoTo,
  listChatWorkshopToFinish,
  moveChatWorkshopCard,
  removeChatWorkshopCard,
  setChatWorkshopKind,
} from './workshop';
export type {
  ChatWorkshopCard,
  ChatWorkshopCommand,
  ChatWorkshopKey,
  ChatWorkshopKind,
  ChatWorkshopLayoutOptions,
  ChatWorkshopNodeKind,
  ChatWorkshopToFinish,
  ChatWorkshopTree,
} from './workshop';
