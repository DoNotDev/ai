'use client';
// packages/features/ai/src/chatbot/react/shell.tsx

/**
 * @fileoverview Chat window shell
 * @description Everything the chat window takes from its host page, behind one small interface
 * (owner decision P3, 2026-11-30-chatbot-plug-and-play: a standalone embeddable shell later only
 * swaps this): the open state, the launcher's dock (a bottom-end corner that keeps page focus
 * clear of it) and the i18n instance. `donotdevChatShell` is today's behaviour inside a donotdev
 * app: the overlay store's `isChatOpen`, a `Floating`, the app's `useTranslation`. A shell is a
 * fixed implementation (no state of its own), read from context; the default needs no provider.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { createContext, useContext } from 'react';
import type { ComponentType, CSSProperties, ReactNode } from 'react';

import { Floating } from '@donotdev/components';
import { useOverlay, useOverlayStore, useTranslation } from '@donotdev/core';
import type { Action } from '@donotdev/core';

/** The i18n instance parts the bot uses (i18next's). */
export interface ChatShellI18n {
  addResourceBundle(
    language: string,
    namespace: string,
    resources: Record<string, string>,
    deep?: boolean,
    overwrite?: boolean
  ): unknown;
  getResource(language: string, namespace: string, key: string): unknown;
}

/** What the bot reads from the host's i18n, per namespace (or namespaces). */
export interface ChatShellTranslation {
  /** Translates a key of the namespace (`ns:key` quotes another). */
  t: (key: string, options?: Record<string, unknown>) => string;
  /** The instance; null during the server render and hydration pass. */
  i18n: ChatShellI18n | null;
  /** Current language (the request language during the server render). */
  language: string;
  /** Whether the namespaces are loaded. */
  ready: boolean;
}

/** Props of a shell's launcher dock. */
export interface ChatShellDockProps {
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * What the chat window needs from its host page. One chat per page: the open state is the
 * host's (a donotdev app closes the chat when another overlay opens, and on navigation unless
 * the panel is docked beside the page).
 */
export interface ChatShell {
  /** Hook: whether the chat panel is open. */
  useOpen(): boolean;
  /** Opens or closes the chat panel. */
  setOpen(open: boolean): void;
  /** Hook: the action the page (or the teaser) opened the chat on, until the bot took it. */
  useStart(): Action | null;
  /** Opens the panel on an action, pressed once the bot is ready; null: taken, or given up. */
  setStart(action: Action | null): void;
  /**
   * Tells the host whether the panel is docked beside the page (desktop) or over it (phone):
   * a donotdev app keeps a docked chat open on navigation (owner 2026-12-01).
   */
  setDocked(docked: boolean): void;
  /** Bottom-end corner holding the launcher and the teaser (page focus kept clear of it). */
  Dock: ComponentType<ChatShellDockProps>;
  /** Hook: the host's translations for `namespace` (default: the host's default namespace). */
  useTranslation(namespace?: string | string[]): ChatShellTranslation;
}

// In place, not portalled: `ChatBotMount` renders the launcher at the root of the page, outside any
// scrolling or `contain: layout` ancestor.
function FloatingDock({ style, children }: ChatShellDockProps) {
  return (
    <Floating placement="bottom-end" inPlace style={style}>
      {children}
    </Floating>
  );
}

/**
 * The shell inside a donotdev app: open state in the overlay store (`isChatOpen`, `openChat`,
 * `startChat`, `closeChat`: another overlay, navigation (unless docked, `setChatDocked`) and every chat
 * action close it), a bottom-end
 * `Floating` dock, the app's `useTranslation`.
 */
export const donotdevChatShell: ChatShell = {
  useOpen: () => useOverlay('isChatOpen'),
  setOpen: (open) => {
    const overlay = useOverlayStore.getState();
    if (open) overlay.openChat();
    else overlay.closeChat();
  },
  useStart: () => useOverlay('chatStart'),
  setStart: (action) => {
    const overlay = useOverlayStore.getState();
    if (action) overlay.startChat(action);
    else overlay.clearChatStart();
  },
  setDocked: (docked) => useOverlayStore.getState().setChatDocked(docked),
  Dock: FloatingDock,
  useTranslation: (namespace) => {
    const { t, i18n, language, ready } = useTranslation(namespace);
    return {
      t: (key, options) => t(key, options),
      i18n: i18n ?? null,
      language,
      ready,
    };
  },
};

const ChatShellContext = createContext<ChatShell>(donotdevChatShell);

/**
 * Provides another shell to the chat below it (a standalone embed). Not needed in a donotdev app:
 * the default is {@link donotdevChatShell}.
 */
export const ChatShellProvider = ChatShellContext.Provider;

/** The shell of the chat being rendered. */
export const useChatShell = (): ChatShell => useContext(ChatShellContext);
