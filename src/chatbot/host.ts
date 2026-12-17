// packages/features/ai/src/chatbot/host.ts

/**
 * @fileoverview Chatbot host registration
 * @description What the app gives its bot's browser side, once, in client code, as a React hook
 * registered at module load, before the first render (pattern: `configureProviders` in
 * `src/config/providers.ts`): `registerChatbotHost(useAppChatHost)`. The host holds only what
 * runs or renders in the browser: the browser capabilities' handlers (open the cart, the
 * sign-in sheet), card renderers, custom step components, the hand-over address and how the
 * widget looks. Facts, permissions, lookups and texts are the server's (`defineAI`). The bot
 * calls the registered hook on every render (so the hook order never changes: register before
 * rendering, never later).
 *
 * @version 0.2.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import type { ChatHostHandoff } from './handoff';
import type {
  ChatAvatar,
  ChatBotWidgetOptions,
  ChatCardRenderer,
  ChatStepRenderer,
} from './react/types';
import type { BrowserHandler } from './store/types';

/** What the registered host hook returns on every render. */
export interface ChatbotHost {
  /**
   * Handlers of the app's browser capabilities (`defineBrowserCapability` on the server), by
   * capability name. Run only on the visitor's press of their button, never on typed text; the
   * panel closes first. Read on each press.
   */
  browser?: Readonly<Record<string, BrowserHandler>>;
  /**
   * Card renderers by `content.cards.kind`, read on every render. The kind `group` draws the
   * group (a brand) a `search` answer carries (`content.group.card`), before its items: the
   * framework has no default look for it.
   */
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  /**
   * Custom step components, by the step's `format` (an app's named format, `date`...) or, without
   * one, its field name. Absent: the framework's step (typed answer, or option buttons).
   */
  steps?: Readonly<Record<string, ChatStepRenderer>>;
  /**
   * The framework's e-mail hand-over, the handler of the built-in `contact` capability when it is
   * a browser one (`contact({ channel: 'mailto' })`): the address, optionally its own subject and
   * body. The visitor's mail app opens on a press of the contact button, never on typed text.
   */
  handoff?: ChatHostHandoff;
  /** How the framework widget looks and behaves (title, teaser, dictation, transcript…). */
  widget?: ChatBotWidgetOptions;
}

/** The host hook an app registers. */
export type UseChatbotHost = () => ChatbotHost;

/** The host of a bot with no browser part. */
const builtinHost: ChatbotHost = {};
const useBuiltinChatbotHost: UseChatbotHost = () => builtinHost;

let registered: UseChatbotHost | null = null;

/**
 * Registers the app's host hook. Call it once at module load, in client code imported before the
 * app renders (e.g. `src/config/chatbot.ts`, imported by the app's entry). A later registration
 * replaces the previous one (hot reload); registering after the bot rendered changes its hook
 * order (React throws).
 *
 * @param useHost - React hook returning the host (browser handlers, cards, steps, hand-over, widget)
 *
 * @example
 * ```ts
 * // src/config/chatbot.ts
 * import { registerChatbotHost } from '@donotdev/ai';
 *
 * function useShopChatHost(): ChatbotHost {
 *   return {
 *     browser: { openCart: () => openCartDrawer() },
 *     cards: { product: ProductCard },
 *     handoff: { email: 'hello@shop.example' },
 *   };
 * }
 * registerChatbotHost(useShopChatHost);
 * ```
 */
export function registerChatbotHost(useHost: UseChatbotHost): void {
  registered = useHost;
}

/**
 * The registered host hook, or the built-in one (no browser part) when none was registered.
 *
 * @returns Host hook
 */
export function getChatbotHostHook(): UseChatbotHost {
  return registered ?? useBuiltinChatbotHost;
}

/**
 * How the launcher looks: static, so apart from the host hook (a hook of live app state, run by
 * the bot), and read by the light code of the page that draws the launcher.
 */
export interface ChatbotLauncherOptions {
  /**
   * Avatar of the launcher and, small, of the panel header (`placement`): a pure component of
   * static data, with the idle motion in CSS. Default: the framework's bot icon.
   */
  avatar?: ChatAvatar;
  /** Accessible name of the launcher, an i18n key (`ns:key`). Default: `ai:chatbot.defaults.launcher`. */
  label?: string;
}

const builtinLauncher: ChatbotLauncherOptions = {};
let registeredLauncher: ChatbotLauncherOptions = builtinLauncher;

/**
 * Registers how the launcher looks (avatar, label). Call it once at module load, next to
 * `registerChatbotHost`. Not registered: the framework's bot icon and `ai:chatbot.defaults.launcher`.
 *
 * @param options - Launcher options
 *
 * @example
 * ```ts
 * registerChatbotLauncher({
 *   avatar: ({ placement, speaking, t }) => <ShopAvatar placement={placement} speaking={speaking} label={t('shop:chat.title')} />,
 *   label: 'shop:chat.launcher',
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
