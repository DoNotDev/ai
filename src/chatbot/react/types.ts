// packages/features/ai/src/chatbot/react/types.ts

/**
 * @fileoverview Chat widget types
 * @description Public types of the web widget: what the host gives it (card renderers, custom
 * step components, the avatar, how it looks).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ComponentType, ReactNode } from 'react';

import type { Action, ChatStepView } from '@donotdev/core';

/** A button of a card, as its renderer draws it: the title, the press (runs its capability). */
export interface ChatCardAction {
  title: string;
  press: () => void;
}

/**
 * Renders one card item of an app-defined kind (`content.cards.kind`), the way the app wants:
 * `actions` are the card's buttons (the table's `card.actions` the visitor may press, built from
 * this item; none in a transcript), `disabled` while the bot works.
 */
export type ChatCardRenderer = ComponentType<{
  item: Readonly<Record<string, unknown>>;
  actions: readonly ChatCardAction[];
  disabled: boolean;
}>;

/**
 * A custom step component (`ChatbotHost.steps`): renders the open step (the step message's
 * `live.step`, drawn with that message) and answers it. `answer` is the step's answer (checked by
 * the store, then by the server); `disabled` while `loading`.
 */
export type ChatStepRenderer = ComponentType<{
  step: ChatStepView;
  answer: (value: unknown) => void;
  disabled: boolean;
}>;

/** Proactive message shown next to the launcher (see {@link ChatBotWidgetOptions.teaser}). */
export interface ChatTeaser {
  /** Bubble text, an i18n key (`ns:key`). */
  text: string;
  /** Wait after the page loaded before showing it, in ms. */
  delayMs: number;
  /**
   * The button the bubble presses when clicked: the topic it offers (a capability, its preset
   * arguments), so the visitor never has to ask again on the general welcome. Opened from the
   * teaser there is no welcome: the panel opens on the hint and its buttons, and `start` runs.
   * Absent: nothing runs, the hint (and its `actions`) is the opening.
   */
  start?: Action;
  /**
   * Buttons under the hint once the panel opens on it (a capability each, like the welcome's).
   * `title` is an i18n key (`ns:key`, like `text`); untitled, the capability's title.
   */
  actions?: readonly Action[];
}

/** Avatar renderer of the widget: `launcher` (the launcher) and `header` (the panel's header). */
export type ChatAvatar = (state: {
  speaking: boolean;
  open: boolean;
  placement: 'launcher' | 'header';
  /** Translates a key (`ns:key` quotes another namespace) in the visitor's language. */
  t: (key: string) => string;
}) => ReactNode;

/**
 * How the framework widget looks and behaves (`ChatbotHost.widget`), all optional (framework
 * defaults). The launcher's avatar and label are not here: the page's light code
 * draws it, without the host hook (`registerChatbotLauncher`).
 */
export interface ChatBotWidgetOptions {
  /**
   * Panel title, an i18n key (`ns:key`), on one line in the header: it is the only AI notice
   * (name the bot as one, e.g. "Assistant"). Default: `ai:chatbot.defaults.title`.
   */
  title?: string;
  /**
   * Proactive message: a bubble next to the launcher, `delayMs` after the page loaded, at most
   * once per browser session (`sessionStorage`), never once the visitor used the chat. Clicking it
   * opens the panel (and presses `teaser.start` when set) on the hint, which replaces the
   * welcome; its close button dismisses it.
   */
  teaser?: ChatTeaser;
  /**
   * Open on mount. Default false. The open state lives in the overlay store (`@donotdev/core`
   * `useOverlayStore`: `isChatOpen`, `openChat`, `closeChat`): open the chat from anywhere with
   * `openChat()` (e.g. a "Help" button).
   */
  defaultOpen?: boolean;
  /**
   * Dictation: the typing bar's round button is a mic while the field is empty (stop while
   * listening, the words shown live in the field). On-device only (`processLocally`, no audio
   * leaves the device), where the browser supports it. Default true.
   */
  dictation?: boolean;
  /**
   * "Download the conversation" icon in the header (plain-text transcript). Opt-in, for
   * support-style bots whose users keep conversations as records. Default false.
   */
  transcript?: boolean;
}
