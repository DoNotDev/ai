'use client';
// packages/features/ai/src/chatbot/useChatbot.ts

/**
 * @fileoverview useChatbot (SSOT hook) and the bot's store
 * @description The bot lives in one Zustand store (`createDoNotDevStore`, `useChatbotStore`),
 * its only owner (one bot per app): its engine (created and opened once per identity by the
 * store, never by a mount), the engine's state, the published bot's release, visitor, sign-in
 * claim, busy state and turn queue, the runtime's state (the bot status derives from it) and the
 * instant the window was last closed (unread count). A guest's conversation (`guest`), the turns
 * a page could not confirm saved (`stash`) and the last turn a signed-in tab saved (`notice`) are
 * persisted in `localStorage` (`CHATBOT_STORAGE_KEY`, versioned), shared by the browser's tabs
 * (`syncAcrossTabs`) and read after mount only. One writer ({@link setChatbot}, and
 * {@link setBotEntry} for the per-bot records); the runtime (creating, opening, transitions) is
 * in the bot's chunk (`./react/botRuntime`): this module stays light.
 * `useChatbot(key)` reads one key of the bot's API (`ChatbotAPI`, `@donotdev/core`): everything a
 * custom UI needs, headless. The window's open state is the shell's (the overlay store's
 * `isChatOpen`). One bot per app.
 *
 * @version 0.2.0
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
  ChatbotHistory,
  ChatEntry,
  ChatFacts,
  ChatRelease,
  ChatTenant,
  ChatText,
  ChatTurnRow,
  ChatVisibleChoice,
  FeatureStatus,
} from '@donotdev/core';

import { getActiveMessageId } from './react/helpers';
import { useChatShell } from './react/shell';
import type { ChatShell } from './react/shell';
import type { ChatWidgetProps } from './react/types';
import type { ChatTurnQueue } from './turnQueue';
import type { ChatEngine, ChatEngineSnapshot, ChatEngineState } from './types';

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

/** `localStorage` key of the bot's persisted part (`guest`, `stash`, `notice`). */
export const CHATBOT_STORAGE_KEY = 'dndev-chatbot';

/** Version of the persisted part: a copy of another version is dropped on read. */
export const CHATBOT_STORAGE_VERSION = 1;

/** A guest's conversation is cleared after this long without a turn (owner 2026-12-08), in ms. */
export const CHAT_GUEST_IDLE_MS = 30 * 60_000;

/** A guest's conversation kept in the browser (every tab of it), cleared 30 minutes after its last turn. */
export interface ChatGuestCopy {
  /** The engine's last settled state (`engine.snapshot()`), restored with `engine.restore`. */
  snapshot: ChatEngineSnapshot;
  /** ISO instant of its last turn (a restore or another tab's copy does not move it). */
  at: string;
}

/** The last turn a tab saved for a signed-in visitor: the other tabs read the conversation again. */
export interface ChatTurnNotice {
  userId: string;
  conversationId: string;
  seq: number;
}

/** What the store runs the engine with: the widget's props (actions closing the panel) and the live translation. */
export interface ChatbotEngineOptions extends ChatWidgetProps {
  /** Translates a tenant text with the latest live values. */
  translate: (text: ChatText) => string;
}

/** The release rows the published bot read for one set of levels, parsed. */
export interface ChatbotReleaseRead {
  /** Bot, language and levels the rows were read for (`chatReleaseKey`). */
  key: string;
  /** The visitor's release, or null (no published release). */
  release: ChatRelease | null;
  /** The release's tenant once its texts are registered, or null. */
  tenant: ChatTenant | null;
  /** A malformed row, or null. */
  error: Error | null;
}

/** The tree the published bot shows, with the session and the facts it was shown for. */
export interface ChatbotShown {
  release: ChatRelease;
  tenant: ChatTenant;
  /** The signed-in visitor, null for a guest. */
  userId: string | null;
  facts: ChatFacts;
}

/**
 * State of the bot's store: everything the bot does (one bot per app). Written only through
 * {@link setChatbot}, {@link setBotEntry} and the bot's runtime (`./react/botRuntime`).
 */
export interface ChatbotStoreState {
  /**
   * The runtime's state: `none` while no bot runtime is mounted, `loading` while it loads,
   * `failed` when the bot is on but cannot run (logged once). An engine means ready.
   */
  runtime: ChatbotRuntimeState;
  /** The bot's engine (created and opened once per identity, never per mount), or null. */
  engine: ChatEngine | null;
  /** Identity of the engine: another replaces it (a tenant's tree; the published bot: visitor, release, reloads). */
  engineKey: string | null;
  /** The engine's tenant. */
  tenant: ChatTenant | null;
  /** The engine's state (mirrored on every change), or null. */
  conversation: ChatEngineState | null;
  /** The conversation source's `open` has not settled: the conversation must not start. */
  opening: boolean;
  /** The facts last applied to the engine (a change is applied once). */
  facts: ChatFacts;
  /** The latest options handed to the store: the engine's callbacks read them. */
  options: ChatbotEngineOptions | null;
  /** Stops mirroring the engine (it was replaced), or null. */
  stopEngine: (() => void) | null;
  /** Translates a bot text with the latest live values (stable per engine), or null. */
  translate: ((text: ChatText) => string) | null;
  /** The visitor's past conversations (stable per engine), or null. */
  history: ChatbotHistory | null;
  /** The panel is open (the shell's state): the first open starts the conversation. */
  open: boolean;
  /** ISO instant the window was last closed (null while open or before a first open). */
  closedAt: string | null;
  /** Busy: the launcher disabled, the panel's typing dots, every control off. */
  busy: boolean;
  /** The teaser bubble to show above the launcher, or null. */
  teaser: ChatLauncherTeaser | null;
  /** How the panel was first opened (set by the launcher before the runtime loads), or null. */
  entry: ChatEntry | null;
  /** The chat panel is on screen: the launcher's placeholder panel gives way to it. */
  panelMounted: boolean;
  /** The published bot's turn queue (created once per page, the stash taken), null before it starts. */
  queue: ChatTurnQueue | null;
  /** The last release read (the current levels' once read). */
  read: ChatbotReleaseRead | null;
  /** The tree on screen (kept while a new visitor's loads), or null. */
  shown: ChatbotShown | null;
  /** The visitor the bot last saw: an id, null for a guest, undefined before the first. */
  visitor: string | null | undefined;
  /** The audiences and status of that visitor (their access), undefined before the first. */
  access: string | undefined;
  /** The current sign-in's claim of the guest conversation (the account's conversation awaits it), or null. */
  claim: Promise<void> | null;
  /** `appConfig.ai.chatbot.userChangeDelayMs` (0: no freeze). */
  userChangeDelayMs: number;
  /** True for `userChangeDelayMs` after each user change (sign-in, sign-out, an audience or status change). */
  userChange: boolean;
  /** Each reload opens the conversation again (a sign-out, a conflict, another tab's turn). */
  reloads: number;
  /** The problem last logged (one log per distinct reason), or null. */
  reported: string | null;
  /** Persisted: a guest's conversation, by bot id. */
  guest: Readonly<Record<string, ChatGuestCopy>>;
  /** Persisted: the turns a page could not confirm saved, by bot id (the next page sends them). */
  stash: Readonly<Record<string, readonly ChatTurnRow[]>>;
  /** Persisted: the last turn saved for a signed-in visitor, by bot id. */
  notice: Readonly<Record<string, ChatTurnNotice>>;
}

/** The persisted part of the store. */
type ChatbotPersisted = Pick<ChatbotStoreState, 'guest' | 'stash' | 'notice'>;

/** The persist API the store factory attaches (zustand `persist`). */
interface ChatbotPersistApi {
  hasHydrated(): boolean;
  rehydrate(): Promise<void>;
  onFinishHydration(listener: (state: ChatbotStoreState) => void): () => void;
}

/** True once the persisted part was read in this page (writes wait for it: never an empty copy over the stored one). */
const storageRead = (): boolean => chatbotPersistApi().hasHydrated();

/**
 * `localStorage`, reached only when used (never at module load, never on the server: reads happen
 * after mount, writes only once read).
 */
const chatbotStorage = {
  getItem: (name: string): { state: Partial<ChatbotStoreState>; version?: number } | null => {
    const raw = window.localStorage.getItem(name);
    // why: the store's own JSON (setItem below); a foreign version is dropped by `migrate`.
    return raw === null
      ? null
      : (JSON.parse(raw) as {
          state: Partial<ChatbotStoreState>;
          version?: number;
        });
  },
  setItem: (name: string, value: { state: Partial<ChatbotStoreState>; version?: number }): void => {
    if (!storageRead()) return;
    window.localStorage.setItem(name, JSON.stringify(value));
  },
  removeItem: (name: string): void => {
    window.localStorage.removeItem(name);
  },
};

const EMPTY_PERSISTED: ChatbotPersisted = { guest: {}, stash: {}, notice: {} };

/**
 * The bot's store (one bot per app). Read it through `useChatbot` and selectors; write it only
 * through this module's setters and the bot's chunk (`./react`).
 */
export const useChatbotStore = createDoNotDevStore<ChatbotStoreState>({
  name: 'ai-chatbot',
  lifecycle: false,
  createStore: () => ({
    runtime: 'none',
    engine: null,
    engineKey: null,
    tenant: null,
    conversation: null,
    opening: false,
    facts: {},
    options: null,
    stopEngine: null,
    translate: null,
    history: null,
    open: false,
    closedAt: null,
    busy: false,
    teaser: null,
    entry: null,
    panelMounted: false,
    queue: null,
    read: null,
    shown: null,
    visitor: undefined,
    access: undefined,
    claim: null,
    userChangeDelayMs: 0,
    userChange: false,
    reloads: 0,
    reported: null,
    ...EMPTY_PERSISTED,
  }),
  persistOptions: {
    name: CHATBOT_STORAGE_KEY,
    version: CHATBOT_STORAGE_VERSION,
    storage: chatbotStorage,
    partialize: (state): Partial<ChatbotStoreState> => ({
      guest: state.guest,
      stash: state.stash,
      notice: state.notice,
    }),
    // Another version's copy is dropped (a later shape change starts empty).
    migrate: (): Partial<ChatbotStoreState> => EMPTY_PERSISTED,
    skipHydration: true,
    syncAcrossTabs: true,
  },
});

/** The store's persist API (attached by the factory's `persist`). */
export function chatbotPersistApi(): ChatbotPersistApi {
  // why: the domain store's type omits the `persist` mutator the factory attaches with persistOptions.
  return (useChatbotStore as unknown as { persist: ChatbotPersistApi }).persist;
}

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
 * The store's one writer: sets the given keys (the launcher sets `entry`, `panelMounted`; the
 * panel and the runtime the rest).
 *
 * @param patch - The keys to set
 */
export function setChatbot(patch: Partial<ChatbotStoreState>): void {
  useChatbotStore.setState(patch);
}

/** The per-bot records of the store (persisted). */
type ChatbotBotRecords = Pick<ChatbotStoreState, 'guest' | 'stash' | 'notice'>;

/**
 * Sets (a value) or removes (undefined) one bot's entry of a per-bot record; nothing when
 * already so.
 *
 * @param field - The record
 * @param bot - The bot
 * @param value - The entry, or undefined to remove it
 */
export function setBotEntry<F extends keyof ChatbotBotRecords>(
  field: F,
  bot: string,
  value: ChatbotBotRecords[F][string] | undefined
): void {
  const record = useChatbotStore.getState()[field];
  if (record[bot] === value) return;
  const { [bot]: _previous, ...rest } = record;
  useChatbotStore.setState({
    [field]: value === undefined ? rest : { ...rest, [bot]: value },
  } as Partial<ChatbotStoreState>);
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
  choose: call((engine, choiceId: string, nodeId?: string, messageId?: string) =>
    engine.choose(choiceId, nodeId, messageId)
  ),
  send: call((engine, text: string) => engine.type(text)),
  // « New conversation »: the widget's `onNewConversation` first (the published bot saves its
  // queued turns), then the restart.
  restart: call(async (engine) => {
    await useChatbotStore.getState().options?.onNewConversation?.();
    await engine.restart();
  }),
  rate: (...args: Parameters<ChatEngine['rate']>) => requireEngine().rate(...args),
  rateStored: (...args: Parameters<ChatEngine['rateStored']>) =>
    requireEngine().rateStored(...args),
} satisfies Partial<ChatbotAPI>;

/** Window actions per shell (stable references). */
const windowActions = new WeakMap<ChatShell, Pick<ChatbotAPI, 'open' | 'close' | 'toggle'>>();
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
function liveChoices(conversation: ChatEngineState | null): readonly ChatVisibleChoice[] {
  if (!conversation || conversation.status !== 'waiting') return NO_CHOICES;
  const id = getActiveMessageId(conversation);
  const message = conversation.messages.find((m) => m.id === id);
  const output = message?.outputs.find((o) => o.type === 'choices');
  return output?.type === 'choices' ? output.choices : NO_CHOICES;
}

/** Bot messages after the last close. */
function unreadOf(state: ChatbotStoreState): number {
  const { closedAt, conversation } = state;
  if (closedAt === null || !conversation) return 0;
  return conversation.messages.filter((message) => message.actor === 'bot' && message.at > closedAt)
    .length;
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
    case 'canType':
      return conversation?.canType ?? false;
    case 'typingLimitReached':
      return conversation?.typingLimitReached ?? false;
    case 'ratings':
      return conversation?.ratings ?? DEGRADED_CHATBOT_API.ratings;
    case 'conversationId':
      return conversation?.conversationId ?? null;
    case 'opening':
      return state.opening;
    case 'busy':
      return state.busy;
    case 'activeMessageId':
      return conversation ? getActiveMessageId(conversation) : null;
    case 'currentNode': {
      const id = conversation?.currentNodeId ?? null;
      return id === null ? null : (state.tenant?.tree.nodes[id] ?? null);
    }
    case 'disabledChoices':
      return conversation?.disabledChoices ?? DEGRADED_CHATBOT_API.disabledChoices;
    case 'history':
      return state.history;
    case 'translate':
      return state.translate ?? DEGRADED_CHATBOT_API.translate;
  }
}

const isEngineAction = (key: keyof ChatbotAPI): key is keyof typeof ENGINE_ACTIONS =>
  Object.hasOwn(ENGINE_ACTIONS, key);

/**
 * The bot's API, one key at a time (framework pattern, like `useAuth(key)`): state (`messages`,
 * `choices`, `isOpen`, `unread`, `canType`, `ratings`, `status`…) and actions (`open`,
 * `close`, `toggle`, `start`, `choose`, `send`, `rate`, `restart`,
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
    key === 'isOpen' || key === 'open' || key === 'close' || key === 'toggle' || isEngineAction(key)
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
