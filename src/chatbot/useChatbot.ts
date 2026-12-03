'use client';
// packages/features/ai/src/chatbot/useChatbot.ts

/**
 * @fileoverview useChatbot (SSOT hook) and the bot's store
 * @description The bot's state lives in one Zustand store (`createDoNotDevStore`,
 * `useChatbotStore`): the running engine, its conversation state, the runtime's state (the bot
 * status derives from both) and the instant the window was last closed (unread count). The bot
 * runtime (`ChatBot`, or a code-defined `ChatWidget`) attaches its engine (`attachChatEngine`); `useChatbot(key)` reads one key of the
 * bot's API (`ChatbotAPI`, `@donotdev/core`): everything a custom UI needs, headless. The window's
 * open state is the shell's (the overlay store's `isChatOpen`). One bot per app.
 *
 * @version 0.1.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import {
  createDoNotDevStore,
  DEGRADED_CHATBOT_API,
  DoNotDevError,
  ERROR_CODES,
  FEATURE_STATUS,
  useAIConfig,
} from '@donotdev/core';
import type {
  ChatbotAPI,
  ChatEntry,
  ChatFormOutput,
  ChatText,
  ChatVisibleChoice,
  FeatureStatus,
} from '@donotdev/core';

import { getActiveMessageId } from './react/helpers';
import { useChatShell } from './react/shell';
import type { ChatShell } from './react/shell';
import type { ChatEngine, ChatEngineState } from './types';

/** What the bot runtime (`ChatBot`) reports: not mounted, loading, or unable to run. */
export type ChatbotRuntimeState = 'none' | 'loading' | 'failed';

/** The teaser bubble the running widget hands to the launcher, which draws it above itself. */
export interface ChatLauncherTeaser {
  /** Translated bubble text. */
  text: string;
  /** The visitor clicked the bubble: open the panel (on the teaser's topic). */
  onOpen: () => void;
  /** The visitor dismissed the bubble. */
  onDismiss: () => void;
}

/** State of the bot's store. */
export interface ChatbotStoreState {
  /**
   * The runtime's state: `none` while no bot runtime is mounted, `loading` while it loads,
   * `failed` when the bot is on but cannot run (logged once). An attached engine means ready.
   */
  runtime: ChatbotRuntimeState;
  /** The attached engine, or null. */
  engine: ChatEngine | null;
  /** The attached engine's state (mirrored on every change), or null. */
  conversation: ChatEngineState | null;
  /** Translates a bot text with the latest live values (set by the runtime). */
  translate: ((text: ChatText) => string) | null;
  /** ISO instant the window was last closed (null while open or before a first open). */
  closedAt: string | null;
  /** The visitor's tree is loading (role, tier or language changed): the launcher is busy. */
  busy: boolean;
  /** The teaser bubble to show above the launcher, or null. */
  teaser: ChatLauncherTeaser | null;
  /** How the panel was first opened (set by the launcher before the runtime loads), or null. */
  entry: ChatEntry | null;
  /** The chat panel is on screen: the launcher's placeholder panel gives way to it. */
  panelMounted: boolean;
}

/**
 * The bot's store (one bot per app). Read it through `useChatbot`; write it only through
 * {@link attachChatEngine}, {@link setChatbotRuntime} and {@link setChatbotOpen}.
 */
export const useChatbotStore = createDoNotDevStore<ChatbotStoreState>({
  name: 'ai-chatbot',
  lifecycle: false,
  createStore: () => ({
    runtime: 'none',
    engine: null,
    conversation: null,
    translate: null,
    closedAt: null,
    busy: false,
    teaser: null,
    entry: null,
    panelMounted: false,
  }),
});

/**
 * The bot status from the store: `ready` with an attached engine, else `error` (runtime failed),
 * `initializing` (runtime loading) or `degraded` (no runtime).
 *
 * @param state - Store state
 * @returns Feature status
 */
export function chatbotStatusOf(state: ChatbotStoreState): FeatureStatus {
  if (state.engine) return FEATURE_STATUS.READY;
  if (state.runtime === 'failed') return FEATURE_STATUS.ERROR;
  if (state.runtime === 'loading') return FEATURE_STATUS.INITIALIZING;
  return FEATURE_STATUS.DEGRADED;
}

/**
 * Sets the runtime's state (`ChatBot`: `loading` on mount, `failed` on a problem, `none` on
 * unmount). An attached engine makes the bot ready whatever this says.
 *
 * @param runtime - New state
 */
export function setChatbotRuntime(runtime: ChatbotRuntimeState): void {
  useChatbotStore.setState({ runtime });
}

/**
 * What the running widget tells the launcher (`busy`, `teaser`, `panelMounted`) and what the
 * launcher tells the widget (`entry`). The launcher is mounted before the widget's code loads.
 *
 * @param launcher - The keys to set
 */
export function setChatbotLauncher(
  launcher: Partial<
    Pick<ChatbotStoreState, 'busy' | 'teaser' | 'entry' | 'panelMounted'>
  >
): void {
  useChatbotStore.setState(launcher);
}

/**
 * Records the window opening or closing (unread messages count from the last close).
 *
 * @param open - Whether the window is open now
 */
export function setChatbotOpen(open: boolean): void {
  const { closedAt, conversation } = useChatbotStore.getState();
  if (open) {
    if (closedAt !== null) useChatbotStore.setState({ closedAt: null });
    return;
  }
  // Closing before the conversation started counts nothing as unread.
  if (conversation && conversation.status !== 'idle')
    useChatbotStore.setState({ closedAt: new Date().toISOString() });
}

/**
 * Attaches a running engine to the store (status `ready`) and mirrors its state until detached.
 *
 * @param engine - The engine
 * @param translate - Translates a bot text with the latest live values
 * @returns Detach (engine removed: the status follows the runtime again)
 */
export function attachChatEngine(
  engine: ChatEngine,
  translate: (text: ChatText) => string
): () => void {
  useChatbotStore.setState({
    engine,
    conversation: engine.getState(),
    translate,
  });
  const unsubscribe = engine.subscribe(() =>
    useChatbotStore.setState({ conversation: engine.getState() })
  );
  return () => {
    unsubscribe();
    if (useChatbotStore.getState().engine !== engine) return;
    useChatbotStore.setState({
      engine: null,
      conversation: null,
      translate: null,
      closedAt: null,
    });
  };
}

/** The attached engine, or a rejection naming why there is none. */
function requireEngine(): ChatEngine {
  const engine = useChatbotStore.getState().engine;
  if (!engine) {
    throw new DoNotDevError(
      'The chatbot is not running (not configured, still loading, or failed: see the log)',
      ERROR_CODES.UNAVAILABLE,
      { source: 'ui' }
    );
  }
  return engine;
}

/** Runs an engine call, rejecting (never throwing synchronously) when no engine runs. */
const call =
  <A extends unknown[]>(run: (engine: ChatEngine, ...args: A) => Promise<void>) =>
  (...args: A): Promise<void> => {
    try {
      return run(requireEngine(), ...args);
    } catch (error) {
      return Promise.reject(error);
    }
  };

/** Engine actions: stable references, read the store when called. */
const ENGINE_ACTIONS = {
  start: call((engine, at?: string) => engine.start(at)),
  choose: call((engine, choiceId: string) => engine.choose(choiceId)),
  submit: call((engine, answers: Parameters<ChatEngine['submit']>[0]) =>
    engine.submit(answers)
  ),
  send: call((engine, text: string) => engine.type(text)),
  restart: call((engine) => engine.restart()),
  rateConversation: (...args: Parameters<ChatEngine['rateConversation']>) =>
    requireEngine().rateConversation(...args),
  skipCsatComment: () => requireEngine().skipCsatComment(),
  translate: (text: ChatText) =>
    useChatbotStore.getState().translate?.(text) ?? '',
} satisfies Partial<ChatbotAPI>;

/** Window actions per shell (stable references). */
const windowActions = new WeakMap<
  ChatShell,
  Pick<ChatbotAPI, 'open' | 'close' | 'toggle'>
>();
const windowActionsOf = (
  shell: ChatShell,
  isOpen: () => boolean
): Pick<ChatbotAPI, 'open' | 'close' | 'toggle'> => {
  const cached = windowActions.get(shell);
  if (cached) return cached;
  const actions = {
    open: () => shell.setOpen(true),
    close: () => shell.setOpen(false),
    toggle: () => shell.setOpen(!isOpen()),
  };
  windowActions.set(shell, actions);
  return actions;
};

/** Latest open state per shell, read by `toggle`. */
const lastOpen = new WeakMap<ChatShell, boolean>();

const NO_CHOICES: readonly ChatVisibleChoice[] = [];

/** The live menu's buttons, or none. */
function liveChoices(
  conversation: ChatEngineState | null
): readonly ChatVisibleChoice[] {
  if (!conversation || conversation.status !== 'waiting') return NO_CHOICES;
  const id = getActiveMessageId(conversation);
  const message = conversation.messages.find((m) => m.id === id);
  const output = message?.outputs.find((o) => o.type === 'choices');
  return output?.type === 'choices' ? output.choices : NO_CHOICES;
}

/** The live form, or null. */
function liveForm(conversation: ChatEngineState | null): ChatFormOutput | null {
  if (!conversation || conversation.status !== 'waiting') return null;
  const id = getActiveMessageId(conversation);
  const message = conversation.messages.find((m) => m.id === id);
  const output = message?.outputs.find((o) => o.type === 'form');
  return output?.type === 'form' ? output : null;
}

/** Bot messages after the last close. */
function unreadOf(state: ChatbotStoreState): number {
  const { closedAt, conversation } = state;
  if (closedAt === null || !conversation) return 0;
  return conversation.messages.filter(
    (message) => message.actor === 'bot' && message.at > closedAt
  ).length;
}

type StateKey = Exclude<
  keyof ChatbotAPI,
  keyof typeof ENGINE_ACTIONS | 'open' | 'close' | 'toggle' | 'isOpen'
>;

/** One state key of the API from the store (stable values: store references or primitives). */
function selectState(state: ChatbotStoreState, key: StateKey): unknown {
  const conversation = state.conversation;
  switch (key) {
    case 'status':
      return chatbotStatusOf(state);
    case 'isAvailable':
      return state.engine !== null;
    case 'unread':
      return unreadOf(state);
    case 'conversation':
      return conversation?.status ?? 'idle';
    case 'messages':
      return conversation?.messages ?? DEGRADED_CHATBOT_API.messages;
    case 'choices':
      return liveChoices(conversation);
    case 'form':
      return liveForm(conversation);
    case 'canType':
      return conversation?.canType ?? false;
    case 'typingLimitReached':
      return conversation?.typingLimitReached ?? false;
    case 'atEnd':
      return conversation?.atEnd ?? false;
    case 'csat':
      return conversation?.csat ?? null;
    case 'csatComment':
      return conversation?.csatComment ?? null;
    case 'conversationId':
      return conversation?.conversationId ?? null;
  }
}

const isEngineAction = (key: keyof ChatbotAPI): key is keyof typeof ENGINE_ACTIONS =>
  Object.hasOwn(ENGINE_ACTIONS, key);

/**
 * The bot's API, one key at a time (framework pattern, like `useAuth(key)`): state (`messages`,
 * `choices`, `form`, `isOpen`, `unread`, `canType`, `atEnd`, `status`…) and actions (`open`,
 * `close`, `toggle`, `start`, `choose`, `submit`, `send`, `rateConversation`,
 * `skipCsatComment`, `restart`,
 * `translate`). Headless: a custom UI renders from it (`appConfig.ai.chatbot.ui: 'headless'`
 * keeps the bot running without the framework window). Without `appConfig.ai.chatbot` (or
 * `ui: 'none'`) every key is the degraded value (`DEGRADED_CHATBOT_API`). Actions are stable
 * references; engine actions reject with `ERROR_CODES.UNAVAILABLE` while no bot runs.
 *
 * @param key - API key
 * @returns Its value
 *
 * @example
 * ```tsx
 * const messages = useChatbot('messages');
 * const choices = useChatbot('choices');
 * const choose = useChatbot('choose');
 * const open = useChatbot('open');
 * ```
 */
export function useChatbot<K extends keyof ChatbotAPI>(key: K): ChatbotAPI[K] {
  const chatbot = useAIConfig()?.chatbot;
  const configured = chatbot !== undefined && chatbot.ui !== 'none';
  const shell = useChatShell();
  const isOpen = shell.useOpen();
  lastOpen.set(shell, isOpen);
  const value = useChatbotStore((state) =>
    key === 'isOpen' ||
    key === 'open' ||
    key === 'close' ||
    key === 'toggle' ||
    isEngineAction(key)
      ? null
      : selectState(state, key as StateKey)
  );
  const attached = useChatbotStore((state) => state.engine !== null);

  if (!configured && !attached) return DEGRADED_CHATBOT_API[key];
  if (key === 'isOpen') return isOpen as ChatbotAPI[K];
  if (key === 'open' || key === 'close' || key === 'toggle') {
    const actions = windowActionsOf(shell, () => lastOpen.get(shell) ?? false);
    return actions[key as 'open' | 'close' | 'toggle'] as ChatbotAPI[K];
  }
  if (isEngineAction(key)) return ENGINE_ACTIONS[key] as ChatbotAPI[K];
  // A configured bot whose runtime chunk has not mounted yet is loading, not off.
  if (key === 'status' && value === FEATURE_STATUS.DEGRADED)
    return FEATURE_STATUS.INITIALIZING as ChatbotAPI[K];
  return value as ChatbotAPI[K];
}
