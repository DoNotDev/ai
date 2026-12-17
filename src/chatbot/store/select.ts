// packages/features/ai/src/chatbot/store/select.ts

/**
 * @fileoverview The store's state to the bot's API (`ChatbotAPI`), one key at a time
 * @description The selector behind `useChatbot(key)`. It lives with the store (its chunk), not
 * with the hook: the hook is in the page bundle and reads it through the runtime registry
 * (`runtime.ts`). Stable values only: store references, cached objects or primitives.
 *
 * @version 0.2.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { AI_LIMITS, FEATURE_STATUS } from '@donotdev/core';
import type { ChatbotHistory } from '@donotdev/core';

import type { ChatbotSnapshot, ChatbotStateKey } from '../runtime';
import { typedTextMax } from './steps';

/** Bot messages added since the window was last closed. */
function unreadOf(state: ChatbotSnapshot): number {
  const { closedAt } = state;
  if (closedAt === null) return 0;
  return state.messages.filter((m) => m.actor === 'bot' && m.at > closedAt)
    .length;
}

/** The server lists the `history` capability for this caller: History exists. */
const hasHistory = (state: ChatbotSnapshot): boolean =>
  state.list?.capabilities.some((c) => c.name === 'history') ?? false;

/**
 * The selector of a store: one `ChatbotAPI` key from its state.
 *
 * @param getState - The store's `getState` (History's actions go through it)
 * @returns `select(state, key)`
 */
export function createChatbotSelect(
  getState: () => ChatbotSnapshot
): (state: ChatbotSnapshot, key: ChatbotStateKey) => unknown {
  /** History's actions, through the store (one stable object). */
  const history: ChatbotHistory = {
    open: () => getState().openHistory(),
    show: (contextId) => getState().showPast(contextId),
    close: () => getState().closeHistory(),
    rate: (seq, value) => getState().ratePast(seq, value),
  };

  return (state, key) => {
    switch (key) {
      case 'status':
        return state.status;
      case 'isAvailable':
        return state.status === FEATURE_STATUS.READY;
      case 'unread':
        return unreadOf(state);
      case 'loading':
        return state.view.loading;
      case 'messages':
        return state.view.messages;
      case 'canType':
        return state.view.canType;
      case 'textMax': {
        const flow = state.flow;
        const open =
          flow && typeof flow.at === 'number' ? flow.steps[flow.at] : undefined;
        return typedTextMax(
          open,
          state.list?.settings.textMax ?? AI_LIMITS.TEXT_MAX
        );
      }
      case 'limitReached':
        return state.limitReached;
      case 'conversationId':
        return state.contextId;
      case 'ratings':
        return state.ratings;
      case 'history':
        return hasHistory(state) ? history : null;
      case 'historyView':
        return hasHistory(state) ? state.historyView : null;
      case 'seen':
      case 'reopened':
      case 'dictation':
      case 'send':
      case 'choose':
      case 'edit':
      case 'cancel':
      case 'restart':
      case 'rate':
      case 'see':
      case 'reopen':
      case 'setDictation':
      case 'retry':
        return state[key];
    }
  };
}
