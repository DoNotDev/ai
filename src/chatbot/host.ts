// packages/features/ai/src/chatbot/host.ts

/**
 * @fileoverview Chatbot host registration
 * @description The app implements its bot's host contract once, in client code, as a React hook
 * (facts are live app state) and registers it at module load, before the first render
 * (pattern: `configureProviders` in `src/config/providers.ts`): `registerChatbotHost(useAppChatHost)`.
 * The bot calls the registered hook on every render (so the hook order never changes: register
 * before rendering, never later). No host registered: the bot runs on the session facts only
 * (role, tier, signed in), and a published contract that names app parts fails loud (logged, bot
 * not shown, page unaffected).
 *
 * @version 0.1.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import type { ChatFacts } from '@donotdev/core';

import type { ChatTextParams } from './react/helpers';
import type { ChatBotWidgetOptions, ChatCardRenderer } from './react/types';
import type { ChatActionHandler, ChatResolver } from './types';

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
  /** Live text values the contract declares (`{{name}}`), read on every render. */
  params?: ChatTextParams;
  /**
   * Action handlers by contract action name. Read once, when the conversation engine is created:
   * read changing values through refs.
   */
  actions?: Readonly<Record<string, ChatActionHandler>>;
  /** Lookups (engine resolvers) by contract lookup name. Read once, like `actions`. */
  lookups?: Readonly<Record<string, ChatResolver>>;
  /** Card renderers by contract card kind, read on every render. */
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  /** How the framework widget looks and behaves (title, avatar, teaser, persistence…). */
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
