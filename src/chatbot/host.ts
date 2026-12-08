// packages/features/ai/src/chatbot/host.ts

/**
 * @fileoverview Chatbot host registration
 * @description The app implements its bot's host contract once, in client code, as a React hook
 * (facts are live app state) and registers it at module load, before the first render
 * (pattern: `configureProviders` in `src/config/providers.ts`): `registerChatbotHost(useAppChatHost)`.
 * The bot calls the registered hook on every render (so the hook order never changes: register
 * before rendering, never later). No host registered: the bot runs on the session facts only
 * (`audience`), and a published contract that names app parts fails loud (logged, bot
 * not shown, page unaffected).
 *
 * @version 0.1.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import type { ChatFacts, ChatText, ChatTextParam } from '@donotdev/core';

import type {
  ChatAvatar,
  ChatBotWidgetOptions,
  ChatCardRenderer,
} from './react/types';
import type { ChatActionHandler, ChatResolver } from './types';

/**
 * Live text values as a host gives them, by placeholder name: an unset one may be absent,
 * `undefined` or `null` (it renders empty).
 */
export type ChatHostParams = Readonly<
  Record<string, ChatTextParam | null | undefined>
>;

/**
 * What the registered host hook returns on every render: the implementation of the contract
 * (`appConfig.ai.chatbot.contract`) and how the widget looks.
 */
export interface ChatbotHost {
  /**
   * False while the facts the conversation starts from are not final (a profile still loading):
   * the bot waits, nothing is shown. True: the bot runs.
   */
  ready: boolean;
  /** App facts the contract declares, current values (synced on every render). */
  facts?: ChatFacts;
  /**
   * Live text values the contract declares (`{{name}}`), read on every render. Pass them as they
   * are: an unset one (absent, `undefined` or `null`) renders empty, and the tree hides its line
   * through the matching fact.
   */
  params?: ChatHostParams;
  /**
   * Action handlers by contract action name. Read once, when the conversation engine is created:
   * read changing values through refs.
   */
  actions?: Readonly<Record<string, ChatActionHandler>>;
  /** Lookups (engine resolvers) by contract lookup name. Read once, like `actions`. */
  lookups?: Readonly<Record<string, ChatResolver>>;
  /** Card renderers by contract card kind, read on every render. */
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  /** How the framework widget looks and behaves (title, teaser, dictation, transcript…). */
  widget?: ChatBotWidgetOptions;
}

/** The host hook an app registers. */
export type UseChatbotHost = () => ChatbotHost;

/** The host of a bot with no app part: ready at once, session facts only. */
const builtinHost: ChatbotHost = { ready: true };
const useBuiltinChatbotHost: UseChatbotHost = () => builtinHost;

let registered: UseChatbotHost | null = null;

/**
 * Registers the app's host hook. Call it once at module load, in client code imported before the
 * app renders (e.g. `src/config/chatbot.ts`, imported by the app's entry). A later registration
 * replaces the previous one (hot reload); registering after the bot rendered changes its hook
 * order (React throws).
 *
 * @param useHost - React hook returning the host (facts, live values, actions, lookups, cards, widget)
 *
 * @example
 * ```ts
 * // src/config/chatbot.ts
 * import { registerChatbotHost } from '@donotdev/ai';
 *
 * function useShopChatHost(): ChatbotHost {
 *   const cart = useCart();
 *   return {
 *     ready: true,
 *     facts: { cartCount: cart.count },
 *     actions: { openCart: () => openCartDrawer() },
 *   };
 * }
 * registerChatbotHost(useShopChatHost);
 * ```
 */
export function registerChatbotHost(useHost: UseChatbotHost): void {
  registered = useHost;
}

/**
 * The registered host hook, or the built-in one (no app part) when none was registered.
 *
 * @returns Host hook
 */
export function getChatbotHostHook(): UseChatbotHost {
  return registered ?? useBuiltinChatbotHost;
}

/** Whether the app registered a host (`registerChatbotHost`). */
export function hasChatbotHost(): boolean {
  return registered !== null;
}

/**
 * How the launcher looks, known before the bot's code loads: the framework renders the launcher
 * in the server HTML, so it cannot come from the host hook (a hook of live app state that runs
 * only once the bot's code is loaded).
 */
export interface ChatbotLauncherOptions {
  /**
   * Avatar of the launcher (also drawn, large, on the panel's welcome screen) and, small, of the
   * panel header (`placement`). Rendered in the server
   * HTML: a pure component of static data, with the idle motion in CSS. Default: the framework's
   * bot icon.
   */
  avatar?: ChatAvatar;
  /** Accessible name of the launcher (`ns:key` quotes another namespace). Default: `ai:chatbot.defaults.launcher`. */
  label?: ChatText;
  /**
   * Load the bot's code this many milliseconds after the page loaded, without a tap. Needed for
   * what only the running bot can do on its own: the host's `teaser` (set it to the teaser's
   * delay) and `widget.defaultOpen`. Absent (the default): the code loads on intent only (a tap,
   * or the pointer or focus reaching the launcher).
   */
  preloadAfterMs?: number;
}

const builtinLauncher: ChatbotLauncherOptions = {};
let registeredLauncher: ChatbotLauncherOptions = builtinLauncher;

/**
 * Registers how the launcher looks (avatar, label, preload). Call it once at module load, next to
 * `registerChatbotHost`. Not registered: the framework's bot icon and `ai:chatbot.defaults.launcher`.
 *
 * @param options - Launcher options
 *
 * @example
 * ```ts
 * registerChatbotLauncher({
 *   avatar: ({ placement, speaking, t }) => <ShopAvatar placement={placement} speaking={speaking} label={t('shop:chat.title')} />,
 *   label: { key: 'shop:chat.launcher' },
 *   preloadAfterMs: 8000, // the host's teaser shows after 8 s: its code must be there
 * });
 * ```
 */
export function registerChatbotLauncher(options: ChatbotLauncherOptions): void {
  registeredLauncher = options;
}

/**
 * The registered launcher options (empty when none: the framework's defaults).
 *
 * @returns Launcher options
 */
export function getChatbotLauncher(): ChatbotLauncherOptions {
  return registeredLauncher;
}
