// packages/features/ai/src/chatbot/editor/index.ts

/**
 * @fileoverview Chat tree editor entry (`@donotdev/ai/chatbot/editor`)
 * @description Visual editor of a decision tree (admin, client only), built on React Flow
 * (`@xyflow/react`, optional peer: only this entry imports it) and its base stylesheet. Also the
 * editor's pure parts: layout, edits, condition sentences, store. Documents and the audience cut are in `@donotdev/ai/chatbot`, the
 * storage calls in `@donotdev/ai/chatbot/admin`.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

export { ChatTreeEditor } from './ChatTreeEditor';
export type { ChatTreeEditorProps } from './ChatTreeEditor';
export type {
  ChatEditorContext,
  ChatEditorOption,
  ChatEditorParam,
} from './context';
export { useChatTreeEditorStore } from './store';
export type { ChatTreeEditorErrorKind, ChatTreeEditorState } from './store';
export {
  CHAT_EDITOR_ID_PATTERN,
  CHAT_EDITOR_PROMPT_MAX_LENGTH,
  addChatChoice,
  addChatNode,
  addChatRoot,
  findNodeReferences,
  moveChatChoice,
  moveChatRoot,
  removeChatChoice,
  removeChatNode,
  removeChatRoot,
  removeUnreferencedChatTexts,
  setChatChoice,
  setChatNode,
  setChatRootCondition,
  setChatText,
  setChatTextCondition,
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
