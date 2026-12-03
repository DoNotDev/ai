// packages/features/ai/src/chatbot/react/types.ts

/**
 * @fileoverview Chat widget types
 * @description Public types of the web widget.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ComponentType, ReactNode } from 'react';

import type { ChatText, ChatTurnContext } from '@donotdev/core';
import type { ChatTurnRecord } from '@donotdev/core';

import type { ChatEngine } from '../types';
import type { UseChatEngineConfig } from './useChatEngine';

/** Renders one card item of an app-defined kind. */
export type ChatCardRenderer = ComponentType<{
  item: Readonly<Record<string, unknown>>;
  engine: ChatEngine;
}>;

/**
 * Uploads a picture of an `image` ask field and returns its reference (URL or storage key, at most
 * `CHAT_IMAGE_REF_MAX` characters): the answer resolvers read. Rejects on failure (the field shows
 * an error and the visitor can try again).
 */
export type ChatImageUploader = (
  file: File,
  context: { fieldId: string; conversationId: string }
) => Promise<string>;

/** Proactive message shown next to the launcher (see {@link ChatWidgetProps.teaser}). */
export interface ChatTeaser {
  /** Bubble text (tenant namespace). */
  text: ChatText;
  /** Wait after mount before showing it, in ms. */
  delayMs: number;
  /**
   * Node the conversation starts at when the bubble is clicked: the topic the bubble offers
   * (e.g. an advice form), so the visitor never has to ask again on the general welcome.
   * Absent: the tree's root, like the launcher. An unknown node throws on click (fail loud).
   */
  start?: string;
}

/** Props of the `ChatWidget` (one tenant: a published bot's, or a code-defined one). */
export interface ChatWidgetProps extends Omit<UseChatEngineConfig, 'onTurn' | 'csat'> {
  /**
   * A new visitor's tree is loading (role, tier or language changed): the launcher stays in
   * place, disabled with `aria-busy` and small animated dots, an open panel shows the typing dots
   * and takes no input. The widget is replaced by the new release's once it is read.
   */
  busy?: boolean;
  /**
   * Called once per turn (user and bot) for storage and metrics, with how the chat was opened
   * (`entry`: launcher, teaser, or anything else = `link`) and the layout (`device`). Return a
   * promise that resolves once the turn is saved: the visitor's bubble then shows its tick
   * (nothing returned: saved at once).
   */
  onTurn?: (turn: ChatTurnRecord, context: ChatTurnContext) => void | Promise<void>;
  /**
   * Panel title, on one line in the header (tenant namespace, `ns:key` quotes another): it is the
   * only AI notice (name the bot as one, e.g. "Assistant"). Default: `ai:chatbot.defaults.title`.
   */
  title?: ChatText;
  /**
   * Avatar, drawn twice: in the launcher and, small, in the panel header (`placement`).
   * Give each placement its own DOM ids (e.g. SVG gradient ids). `speaking` is true while
   * the bot is running a node. Default: the framework's bot icon.
   */
  avatar?: ChatAvatar;
  /** Accessible label of the launcher (tenant namespace). Default: `ai:chatbot.defaults.launcher`. */
  launcherLabel?: ChatText;
  /**
   * Render the launcher (default true). False when a launcher is mounted elsewhere, as the
   * framework's `ChatBot` does (it renders the launcher in the server HTML): the widget then
   * hands its busy state and teaser to that launcher and renders only the panel.
   */
  launcher?: boolean;
  /**
   * Run the engine without rendering anything (the app renders its own UI with `useChatbot`).
   * Default false.
   */
  headless?: boolean;
  /** Card renderers by `cards` output kind. An output kind with no renderer throws (fail loud). */
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  /**
   * Proactive message: a bubble next to the launcher, `delayMs` after mount, at most once per
   * browser session per tenant (`sessionStorage`), never once the panel was opened. Clicking it
   * opens the panel (on `teaser.start` when set); its close button dismisses it. Absent: no teaser.
   */
  teaser?: ChatTeaser;
  /**
   * Open on mount. Default false. The open state lives in the overlay store (`@donotdev/core`
   * `useOverlayStore`: `isChatOpen`, `openChat`, `closeChat`): open the chat from anywhere with
   * `openChat()` (e.g. a "Help" button) and read `isChatOpen` to react to it.
   */
  defaultOpen?: boolean;
  /**
   * Required when the tree has an `image` ask field: uploads the picture and returns its
   * reference. A tree with an image field and no uploader throws when the form renders.
   */
  uploadImage?: ChatImageUploader;
  /**
   * Dictation: the typing bar's round button is a mic while the field is empty (stop while
   * listening, the words shown live in the field). On-device only (`processLocally`, no audio
   * leaves the device), where the browser supports it. Default true.
   */
  dictation?: boolean;
  /** "Download the conversation" icon in the header (plain-text transcript). Default true. */
  transcript?: boolean;
  /**
   * End rating: a bot message with three reply buttons (😞 😐 😊, stored 1-3) once the conversation
   * reaches an end, and before a hand-over action (`handoffActions`) runs; once per
   * conversation, optional for the visitor. After 😞 or 😐 the bot asks what went wrong and the
   * visitor's next typed message is the comment (a Skip button too); after 😊 it thanks.
   * Default true.
   */
  csat?: boolean;
  /** Called with every error thrown by an engine call (also logged with `console.error`). */
  onError?: (error: Error) => void;
}

/** Avatar renderer of the widget (launcher and header). */
export type ChatAvatar = (state: {
  speaking: boolean;
  open: boolean;
  placement: 'launcher' | 'header';
  /** Translates a key (`ns:key` quotes another namespace) in the visitor's language, also in the server HTML. */
  t: (key: string) => string;
}) => ReactNode;

/**
 * How the framework widget of a published bot looks and behaves (`ChatbotHost.widget`): the
 * presentation props of `ChatWidget`, all optional (framework defaults). The launcher's
 * `avatar` and label are not here: the launcher is in the server HTML, before the host hook
 * runs (`registerChatbotLauncher`).
 */
export type ChatBotWidgetOptions = Partial<
  Pick<
    ChatWidgetProps,
    | 'title'
    | 'teaser'
    | 'defaultOpen'
    | 'uploadImage'
    | 'dictation'
    | 'transcript'
    | 'csat'
    | 'persist'
    | 'restartOnFacts'
  >
>;
