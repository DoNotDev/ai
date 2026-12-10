'use client';
// packages/features/ai/src/chatbot/useChatbot.ts

/**
 * @fileoverview useChatbot (SSOT hook)
 * @description The bot's API one key at a time (`ChatbotAPI`, `@donotdev/core`), the `useAuth`
 * pattern: selectors over the headless store singleton (`useChatbotStore`). The single entry point
 * of every chat UI (owner rule 2026-12-10): `messages` is the conversation as complete messages
 * (each bot turn whole: text, titled buttons, content, its live step, summary or buttons on offer)
 * and `loading` the one loading state while the next one is not ready, both built by the store
 * (`view`); then the actions. Nothing is decided here. The window's open state is the shell's (the
 * overlay store's `isChatOpen`); the framework's `ChatBot` tells the store when it opens and
 * closes. Without `appConfig.ai.chatbot` (or with `ui: 'none'`) every key is its degraded value
 * (`DEGRADED_CHATBOT_API`). One bot per app.
 *
 * @version 0.4.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import {
  AI_LIMITS,
  DEGRADED_CHATBOT_API,
  FEATURE_STATUS,
  useAIConfig,
} from '@donotdev/core';
import type { ChatbotAPI, ChatbotHistory } from '@donotdev/core';

import { useChatShell } from './react/shell';
import type { ChatShell } from './react/shell';
import { typedTextMax } from './store/steps';
import { useChatbotStore } from './store/store';
import type { ChatbotActions, ChatbotState } from './store/types';

type State = ChatbotState & ChatbotActions;

/** Typed text is open: a step that takes it, a conversation, or what the server's list says. */
function canTypeOf(state: State): boolean {
  if (!state.list) return false;
  const flow = state.flow;
  if (flow) {
    if (flow.at === 'summary') return false;
    return flow.steps[flow.at]?.kind !== 'boolean';
  }
  return state.conversation !== null || state.list.typing;
}

/** The visitor's past conversations, through the store (one stable object). */
const HISTORY: ChatbotHistory = {
  list: () => useChatbotStore.getState().history(),
  rate: (contextId, seq, value) => useChatbotStore.getState().ratePast(contextId, seq, value),
};

/** Bot messages added since the window was last closed. */
function unreadOf(state: State): number {
  const { closedAt } = state;
  if (closedAt === null) return 0;
  return state.messages.filter((m) => m.actor === 'bot' && m.at > closedAt)
    .length;
}

type WindowKey = 'isOpen' | 'open' | 'close' | 'toggle';
type StateKey = Exclude<keyof ChatbotAPI, WindowKey>;

/** One key of the API from the store (stable values: store references, cached or primitives). */
function select(state: State, key: StateKey): unknown {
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
      return canTypeOf(state);
    case 'textMax': {
      const flow = state.flow;
      const open = flow && flow.at !== 'summary' ? flow.steps[flow.at] : undefined;
      return typedTextMax(open, state.list?.settings.textMax ?? AI_LIMITS.TEXT_MAX);
    }
    case 'limitReached':
      return state.limitReached;
    case 'conversationId':
      return state.contextId;
    case 'ratings':
      return state.ratings;
    case 'history':
      return state.list?.capabilities.some((c) => c.name === 'history')
        ? HISTORY
        : null;
    case 'send':
    case 'choose':
    case 'edit':
    case 'cancel':
    case 'restart':
    case 'rate':
      return state[key];
  }
}

/** Window actions per shell (stable references). */
const windowActions = new WeakMap<
  ChatShell,
  Pick<ChatbotAPI, 'open' | 'close' | 'toggle'>
>();

/** Latest open state per shell, read by `toggle`. */
const lastOpen = new WeakMap<ChatShell, boolean>();

function windowActionsOf(
  shell: ChatShell
): Pick<ChatbotAPI, 'open' | 'close' | 'toggle'> {
  const cached = windowActions.get(shell);
  if (cached) return cached;
  const actions = {
    open: () => shell.setOpen(true),
    close: () => shell.setOpen(false),
    toggle: () => shell.setOpen(!(lastOpen.get(shell) ?? false)),
  };
  windowActions.set(shell, actions);
  return actions;
}

const isWindowKey = (key: keyof ChatbotAPI): key is WindowKey =>
  key === 'isOpen' || key === 'open' || key === 'close' || key === 'toggle';

/**
 * The bot's API, one key at a time (framework pattern, like `useAuth(key)`): the conversation as
 * complete messages (`messages`), one `loading`, the typing state (`canType`, `textMax`,
 * `limitReached`), `ratings`, `status`…, and the actions (`open`, `close`, `toggle`, `send`,
 * `choose`, `edit`, `cancel`, `restart`, `rate`). A UI draws `messages` whole, and the typing dots
 * while `loading` (owner rule 2026-12-10). Headless: a custom UI renders from it
 * (`appConfig.ai.chatbot.ui: 'headless'` keeps the bot running without the framework window).
 * Without `appConfig.ai.chatbot` (or `ui: 'none'`) every key is the degraded value
 * (`DEGRADED_CHATBOT_API`). Actions are stable references.
 *
 * @param key - API key
 * @returns Its value
 *
 * @example
 * ```tsx
 * const messages = useChatbot('messages');
 * const loading = useChatbot('loading');
 * const choose = useChatbot('choose');
 * const last = messages.at(-1);
 * {last?.actions?.map((action) => (
 *   <Button onClick={() => choose({ kind: 'action', action })}>{action.title}</Button>
 * ))}
 * ```
 */
export function useChatbot<K extends keyof ChatbotAPI>(key: K): ChatbotAPI[K] {
  const chatbot = useAIConfig()?.chatbot;
  const configured = chatbot !== undefined && chatbot.ui !== 'none';
  const shell = useChatShell();
  const isOpen = shell.useOpen();
  lastOpen.set(shell, isOpen);
  const value = useChatbotStore((state) =>
    isWindowKey(key) ? null : select(state, key)
  );

  if (!configured) return DEGRADED_CHATBOT_API[key];
  if (key === 'isOpen') return isOpen as ChatbotAPI[K];
  if (isWindowKey(key)) return windowActionsOf(shell)[key as 'open'] as ChatbotAPI[K];
  // why: `select` returns the value of `key` in ChatbotAPI (one case per key)
  return value as ChatbotAPI[K];
}
