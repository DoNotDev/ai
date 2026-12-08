'use client';
// packages/features/ai/src/chatbot/react/ChatWidget.tsx

/**
 * @fileoverview ChatWidget
 * @description Web renderer of the decision-tree chat engine for one tenant (a published bot's
 * tenant, see `ChatBot`, or a code-defined one): a launcher avatar (`ChatLauncher`) opens a
 * WhatsApp-like chat panel (the title in the header says it is the bot). The panel (`ChatWindow`)
 * loads on the first open (`React.lazy`). With `launcher={false}` (the framework's `ChatBot`,
 * whose launcher is in the server HTML) this renders the panel only and hands the launcher its
 * busy state and teaser through the bot's store.
 *
 * The bot's engine is the store's (`useChatbotStore`, `feedChatWidget`): created and opened once
 * per bot and identity, never by a mount, so a remount (another layout's client tree, React's
 * development double effects, the panel's Suspense) shows the same conversation and reopens
 * nothing.
 *
 * The host page is reached through the shell (`useChatShell`, default `donotdevChatShell`): the
 * open state (`isChatOpen` of the overlay store: another overlay opening, navigation (phone only:
 * the docked desktop panel stays beside the new page), or a chat action closes the panel, so the
 * chat never stacks with another overlay; the conversation is
 * kept and one tap reopens it), the launcher's dock (a bottom-end `Floating`, whose size the page
 * keeps focus clear of, C43) and the i18n instance.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { Suspense, lazy, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import type { ChatText } from '@donotdev/core';

import { setChatbot, useChatbot, useChatbotStore } from '../useChatbot';
import { ChatLauncher, DEFAULT_LAUNCHER_LABEL, defaultChatAvatar } from './ChatLauncher';
import { feedChatWidget, leaveChatbot, runChatbotCall } from './botRuntime';
import { COMPACT_QUERY } from './helpers';
import { loadChatWindow } from './loadChatWindow';
import { useChatShell } from './shell';
import type { ChatWidgetProps } from './types';
import { useMediaMatch } from './useMediaMatch';

/** The panel's module, loaded on the first open (or when the visitor points at the launcher). */
const ChatWindow = lazy(loadChatWindow);

// Client-only rendering: the launcher and panel are portalled to <body> (fixed on screen
// whatever the page's transforms or overflow), so nothing renders on the server and the
// hydrated tree always matches.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** `sessionStorage` key marking the teaser as already shown (one bot per app). */
const TEASER_STORAGE_KEY = 'dndev-chatbot-teaser';

/** Default header text (the `ai` namespace, quoted from the tenant's). */
const DEFAULT_TITLE: ChatText = { key: 'ai:chatbot.defaults.title' };

/**
 * Plug-and-play decision-tree chat widget for one tenant: a launcher avatar opens a chat panel.
 * Published bots mount `ChatBot` (it loads the visitor's release and renders this); a
 * code-defined tenant mounts this directly.
 *
 * - The engine is the bot's store's (`feedChatWidget`: one per app, created once per tenant tree,
 *   attached for `useChatbot(key)`; one bot per app): unmounting keeps it, a remount shows the
 *   same conversation. `headless`: the engine runs, nothing renders (the app's UI uses
 *   `useChatbot` and starts the conversation itself, once `conversation.open` settled: a
 *   conversation it resumed is already `waiting`; no History panel).
 * - Title, launcher label and avatar default to the framework's (`ai` namespace, bot icon). No AI
 *   notice besides the title.
 * - `conversation`, `onNewConversation`: the bot's store options. The
 *   conversation is opened once, when the store creates the engine (until it settles the panel
 *   shows only the typing dots and nothing starts), and kept on every settled state.
 * - The first open starts the conversation (`engine.start()`) unless one was opened; the
 *   header's « New conversation » starts another one (`onNewConversation`, then
 *   `engine.restart()`: empty transcript). Turns are kept.
 * - `history`: the header's History button lists the past conversations and opens one
 *   read-only (its answers still rated), with a back arrow.
 * - The panel (`ChatWindow`) loads on the first open.
 * - Phone (below the tablet breakpoint, 768px): a full-screen modal dialog. Wider: a floating non-modal dialog.
 * - Open state in the shell (donotdev: the overlay store's `isChatOpen`, `openChat` /
 *   `closeChat`): any code opens the chat; another overlay opening and every chat action close
 *   it; navigation too on a phone, while the docked desktop panel stays open. One chat per app.
 * - `teaser`: a proactive bubble next to the launcher, once per browser session; clicking it
 *   starts the conversation on the topic it offers (`teaser.start`).
 * - A 👍 / 👎 pair under the latest answer (`engine.rate`), changeable; menus stay tappable once
 *   answered, the picked reply marked.
 * - On-device dictation (`dictation`, the typing bar's mic) where the browser can.
 * - Header "Download" (`transcript`, opt-in) saves a plain-text transcript, named after the title
 *   and the day (`assistant-2026-12-01.txt`).
 * - A speech-bubble cue on the launcher (an avatar alone does not say "chat"), and an unread count
 *   for bot messages that arrived while the panel was closed.
 * - Escape closes the panel; focus moves into the panel on open and back to the launcher on close
 *   (unless something the chat opened took it). Focus never jumps to reply buttons; with a mouse
 *   and keyboard the open typing field takes it; on a touch screen no field is focused by itself.
 * - The typing bar is always there; typing is open only when the engine's `canType` is true;
 *   else the field is disabled with a short placeholder. Every typed message gets one of four
 *   outcomes (another topic, on topic for the step, « please say more », « please stay
 *   courteous »); at a `prompt` or `propose` step the field shows the step's placeholder. Every
 *   typed message is at most `CHAT_ROUTE.TEXT_MAX` characters.
 *   One row: a pill field growing with its text and one round button (mic, send, stop).
 * - Engine errors are logged with `console.error` and passed to `onError`.
 * - `cards` outputs need a renderer per `kind`; a missing one throws.
 *
 * @example
 * ```tsx
 * <ChatWidget
 *   tenant={shopTenant}
 *   facts={{ signedIn, orderCount }}
 *   resolvers={{ orderStatus }}
 *   title={{ key: 'title' }}
 *   launcherLabel={{ key: 'launcher' }}
 *   avatar={({ speaking }) => <ShopAvatar animated={speaking} />}
 *   cards={{ product: ProductCard }}
 *   teaser={{ text: { key: 'teaser' }, delayMs: 8000 }}
 *   onError={reportError}
 * />
 * ```
 */
export function ChatWidget(props: ChatWidgetProps) {
  const shell = useChatShell();
  const { t } = shell.useTranslation(props.tenant.namespace);
  const open = shell.useOpen();
  useEffect(() => feedChatWidget(props, { t, shell, open }));
  useEffect(() => leaveChatbot, []);
  return <ChatWidgetView {...props} />;
}

/** Props of {@link ChatWidgetView}: how the widget looks (the bot itself is the store's). */
export type ChatWidgetViewProps = Pick<
  ChatWidgetProps,
  | 'title'
  | 'avatar'
  | 'launcherLabel'
  | 'launcher'
  | 'headless'
  | 'cards'
  | 'teaser'
  | 'defaultOpen'
  | 'dictation'
  | 'transcript'
>;

/** Sets how the chat was opened, unless something already did (the launcher, the teaser). */
const setEntryOnce = (entry: 'launcher' | 'teaser') => {
  if (useChatbotStore.getState().entry === null) setChatbot({ entry });
};

/**
 * The launcher and the panel, rendered from the bot's API (`useChatbot`, as a headless UI);
 * renders nothing until a bot runs (`isAvailable`). Internal: apps mount
 * `ChatWidget` or `ChatBot`.
 */
export function ChatWidgetView({
  title = DEFAULT_TITLE,
  avatar = defaultChatAvatar,
  launcherLabel = DEFAULT_LAUNCHER_LABEL,
  launcher = true,
  headless = false,
  cards,
  teaser,
  defaultOpen = false,
  dictation = true,
  transcript = false,
}: ChatWidgetViewProps) {
  const available = useChatbot('isAvailable');
  const conversation = useChatbot('conversation');
  const opening = useChatbot('opening');
  const busy = useChatbot('busy');
  const start = useChatbot('start');
  const tt = useChatbot('translate');
  const shell = useChatShell();

  const open = shell.useOpen();
  const [teaserShown, setTeaserShown] = useState(false);
  // The panel's module loads on the first open and stays mounted (the conversation lives in the engine).
  const [windowLoaded, setWindowLoaded] = useState(open);
  if (open && !windowLoaded) setWindowLoaded(true);

  const panelId = `chatbot-panel-${useId()}`;
  const mounted = useSyncExternalStore(subscribeNever, onClient, onServer);

  const changeOpen = (next: boolean) => {
    if (next) setTeaserShown(false);
    shell.setOpen(next);
  };

  /**
   * The teaser offered one topic: the conversation starts there, not on the general welcome
   * (the visitor already said what they want by clicking it).
   */
  const openFromTeaser = (at: string | undefined) => {
    setEntryOnce('teaser');
    if (at !== undefined && !opening && conversation === 'idle') {
      void runChatbotCall(() => start(at));
    }
    changeOpen(true);
  };

  // Docked beside the page (not the phone's full-screen panel): the host keeps it open on
  // navigation, so a result opened from the chat sits beside the conversation (owner 2026-12-01).
  const compact = useMediaMatch(COMPACT_QUERY);
  useEffect(() => {
    shell.setDocked(!compact);
  }, [compact, shell]);

  // `defaultOpen`: open once, on mount.
  useEffect(() => {
    if (defaultOpen) shell.setOpen(true);
  }, [defaultOpen, shell]);

  // Unread: bot messages that arrived after the panel was last closed (the bot's store).
  const unread = useChatbot('unread');

  // Teaser: once per browser session per tenant, never once a conversation exists (started or restored).
  // With the launcher mounted elsewhere the widget loads late: the delay counts from the page load.
  const conversationLive = conversation !== 'idle';
  const teaserDelay = teaser?.delayMs;
  useEffect(() => {
    if (headless || teaserDelay === undefined || open || conversationLive) return;
    if (window.sessionStorage.getItem(TEASER_STORAGE_KEY) !== null) return;
    const wait = launcher ? teaserDelay : Math.max(0, teaserDelay - performance.now());
    const timer = window.setTimeout(() => {
      window.sessionStorage.setItem(TEASER_STORAGE_KEY, '1');
      setTeaserShown(true);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [headless, launcher, teaserDelay, open, conversationLive]);

  const preload = () => {
    if (!windowLoaded) void loadChatWindow();
  };
  const speaking = conversation === 'running';
  const teaserView =
    teaser && teaserShown
      ? {
          text: tt(teaser.text),
          onOpen: () => openFromTeaser(teaser.start),
          onDismiss: () => setTeaserShown(false),
        }
      : null;

  // A launcher mounted elsewhere (the framework's) draws the store's busy state and this
  // widget's teaser. The teaser's click handler reads the latest render through a ref.
  const latestTeaser = useRef(teaserView);
  latestTeaser.current = teaserView;
  const teaserText = teaserView?.text ?? null;
  useEffect(() => {
    if (launcher || teaserText === null) return;
    setChatbot({
      teaser: {
        text: teaserText,
        onOpen: () => latestTeaser.current?.onOpen(),
        onDismiss: () => latestTeaser.current?.onDismiss(),
      },
    });
    return () => setChatbot({ teaser: null });
  }, [launcher, teaserText]);

  if (!mounted || headless || !available) return null;

  return createPortal(
    <>
      {launcher && !open ? (
        <ChatLauncher
          avatar={avatar}
          label={tt(launcherLabel)}
          speaking={speaking}
          busy={busy}
          unread={unread}
          open={open}
          teaser={teaserView}
          panelId={panelId}
          onIntent={preload}
          onPress={() => {
            setEntryOnce('launcher');
            changeOpen(true);
          }}
        />
      ) : null}
      {windowLoaded ? (
        <Suspense fallback={null}>
          <ChatWindow
            open={open}
            panelId={panelId}
            onOpenChange={changeOpen}
            title={title}
            avatar={avatar}
            cards={cards}
            dictation={dictation}
            transcript={transcript}
          />
        </Suspense>
      ) : null}
    </>,
    document.body
  );
}
