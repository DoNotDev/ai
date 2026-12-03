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
 * The host page is reached through the shell (`useChatShell`, default `donotdevChatShell`): the
 * open state (`isChatOpen` of the overlay store: another overlay opening, navigation (phone only:
 * the docked desktop panel stays beside the new page), or a chat action closes the panel, so the
 * chat never stacks with another overlay; the conversation is
 * kept and one tap reopens it), the launcher's dock (a bottom-end `Floating`, whose size the page
 * keeps focus clear of, C43) and the i18n instance.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  Suspense,
  lazy,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

import type { ChatEntry, ChatText, ChatTurnRecord } from '@donotdev/core';

import type { ChatActionHandler } from '../types';
import {
  setChatbotLauncher,
  useChatbot,
  useChatbotStore,
} from '../useChatbot';
import {
  ChatLauncher,
  DEFAULT_LAUNCHER_LABEL,
  defaultChatAvatar,
  focusLauncher,
} from './ChatLauncher';
import { COMPACT_QUERY } from './helpers';
import { loadChatWindow } from './loadChatWindow';
import { useChatShell } from './shell';
import type { ChatShell } from './shell';
import type { ChatWidgetProps } from './types';
import { useChatEngine } from './useChatEngine';
import { useMediaMatch } from './useMediaMatch';

/** The panel's module, loaded on the first open (or when the visitor points at the launcher). */
const ChatWindow = lazy(loadChatWindow);

// Client-only rendering: the launcher and panel are portalled to <body> (fixed on screen
// whatever the page's transforms or overflow), so nothing renders on the server and the
// hydrated tree always matches.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** `sessionStorage` key prefix (+ tenant id) marking the teaser as already shown. */
const TEASER_STORAGE_PREFIX = 'dndev-chatbot-teaser:';


/** Default header text (the `ai` namespace, quoted from the tenant's). */
const DEFAULT_TITLE: ChatText = { key: 'ai:chatbot.defaults.title' };

/**
 * The app's action handlers, each closing the panel first: an action hands the visitor over to
 * the app (a sheet, a page, the mail app), which must not open under or beside the chat.
 */
function closingActions(
  actions: Readonly<Record<string, ChatActionHandler>> | undefined,
  shell: ChatShell
): Readonly<Record<string, ChatActionHandler>> | undefined {
  if (!actions) return undefined;
  return Object.fromEntries(
    Object.entries(actions).map(
      ([id, handler]): [string, ChatActionHandler] => [
        id,
        (payload, ctx) => {
          shell.setOpen(false);
          return handler(payload, ctx);
        },
      ]
    )
  );
}


/**
 * Plug-and-play decision-tree chat widget for one tenant: a launcher avatar opens a chat panel.
 * Published bots mount `ChatBot` (it loads the visitor's release and renders this); a
 * code-defined tenant mounts this directly.
 *
 * - The engine is attached to the bot's store while mounted (`useChatbot(key)` reads it; one
 *   bot per app). `headless`: the engine runs, nothing renders (the app's UI uses `useChatbot`
 *   and starts the conversation itself).
 * - Title, launcher label and avatar default to the framework's (`ai` namespace, bot icon). No AI
 *   notice besides the title.
 * - The first open starts the conversation (`engine.start()`); "Restart" is always available.
 * - The panel (`ChatWindow`) loads on the first open.
 * - Phone (below the tablet breakpoint, 768px): a full-screen modal dialog. Wider: a floating non-modal dialog.
 * - Open state in the shell (donotdev: the overlay store's `isChatOpen`, `openChat` /
 *   `closeChat`): any code opens the chat; another overlay opening and every chat action close
 *   it; navigation too on a phone, while the docked desktop panel stays open. One chat per app.
 * - `teaser`: a proactive bubble next to the launcher, once per browser session; clicking it
 *   starts the conversation on the topic it offers (`teaser.start`).
 * - `persist`: the conversation survives page loads in the tab (restored closed, not restarted).
 * - The end rating (`csat`): a bot message with three reply buttons (😞 😐 😊, 1-3) once the
 *   conversation reaches an end, or before a hand-over action (`handoffActions`); after a poor
 *   score the next typed message is its comment (or skip).
 * - On-device dictation (`dictation`, the typing bar's mic) where the browser can.
 * - Header "Download" saves a plain-text transcript (`transcript`), named after the title and the
 *   day (`assistant-2026-12-01.txt`).
 * - A speech-bubble cue on the launcher (an avatar alone does not say "chat"), and an unread count
 *   for bot messages that arrived while the panel was closed.
 * - `uploadImage` for `image` ask fields.
 * - Escape closes the panel; focus moves into the panel on open and back to the launcher on close
 *   (unless something the chat opened took it). Focus never jumps to reply buttons; with a mouse
 *   and keyboard the open typing field takes it; on a touch screen no field is focused by itself.
 * - The typing bar is always there; typing is open only when the engine's `canType` is true and no
 *   form is open (the form is the input; a form asking for a picture keeps typing open, with an
 *   attach icon); else the field is disabled with a short placeholder. On a `prompt` node the
 *   typed message is its answer (its placeholder and limit). One row: a pill field growing with
 *   its text and one round button (mic, send, stop).
 * - Engine errors are logged with `console.error` and passed to `onError`.
 * - `cards` outputs need a renderer per `kind`; a missing one throws.
 *
 * @example
 * ```tsx
 * <ChatWidget
 *   tenant={shopTenant}
 *   facts={{ signedIn, orderCount }}
 *   restartOnFacts={['signedIn']}
 *   persist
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
export function ChatWidget({
  title = DEFAULT_TITLE,
  avatar = defaultChatAvatar,
  launcherLabel = DEFAULT_LAUNCHER_LABEL,
  launcher = true,
  headless = false,
  busy = false,
  cards,
  teaser,
  defaultOpen = false,
  uploadImage,
  dictation = true,
  transcript = true,
  csat = true,
  onError,
  onTurn,
  ...config
}: ChatWidgetProps) {
  const shell = useChatShell();
  const [actions] = useState(() => closingActions(config.actions, shell));
  // How the chat was opened: set by the launcher and the teaser, else 'link' (`openChat()`, defaultOpen).
  const entryRef = useRef<ChatEntry | null>(null);
  const [latestProps] = useState(() => ({ onTurn }));
  latestProps.onTurn = onTurn;
  const { engine, state, translate: tt } = useChatEngine({
    ...config,
    csat,
    actions,
    onTurn: (turn: ChatTurnRecord) =>
      latestProps.onTurn?.(turn, {
        entry: entryRef.current ?? useChatbotStore.getState().entry ?? 'link',
        device: window.matchMedia(COMPACT_QUERY).matches ? 'phone' : 'desktop',
      }),
  });
  const { t } = shell.useTranslation('ai');

  const open = shell.useOpen();
  const [teaserShown, setTeaserShown] = useState(false);
  // The panel's module loads on the first open and stays mounted (the conversation lives in the engine).
  const [windowLoaded, setWindowLoaded] = useState(open);
  if (open && !windowLoaded) setWindowLoaded(true);

  const panelId = `chatbot-panel-${useId()}`;
  const mounted = useSyncExternalStore(subscribeNever, onClient, onServer);
  const started = useRef(false);
  const wasOpen = useRef(false);

  /** Runs an engine call; errors are logged and reported, never swallowed. */
  const run = (call: () => Promise<void>): Promise<boolean> =>
    call().then(
      () => true,
      (error: unknown) => {
        const failure =
          error instanceof Error ? error : new Error(String(error));
        console.error('[ChatBot] engine call failed', failure);
        onError?.(failure);
        return false;
      }
    );

  const changeOpen = (next: boolean) => {
    if (next) setTeaserShown(false);
    shell.setOpen(next);
  };

  /**
   * The teaser offered one topic: the conversation starts there, not on the general welcome
   * (the visitor already said what they want by clicking it).
   */
  const openFromTeaser = (at: string | undefined) => {
    entryRef.current ??= 'teaser';
    if (at !== undefined && !started.current && state.status === 'idle') {
      started.current = true;
      void run(() => engine.start(at));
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

  /** Reports a widget failure (speech, upload) like an engine error. */
  const report = (error: Error) => {
    console.error('[ChatBot]', error);
    onError?.(error);
  };

  // Unread: bot messages that arrived after the panel was last closed (the bot's store).
  const unread = useChatbot('unread');

  // Teaser: once per browser session per tenant, never once a conversation exists (started or restored).
  // With the launcher mounted elsewhere the widget loads late: the delay counts from the page load.
  const conversationLive = state.status !== 'idle';
  const teaserDelay = teaser?.delayMs;
  const tenantId = config.tenant.id;
  useEffect(() => {
    if (headless || teaserDelay === undefined || open || conversationLive)
      return;
    const key = `${TEASER_STORAGE_PREFIX}${tenantId}`;
    if (window.sessionStorage.getItem(key) !== null) return;
    const wait = launcher
      ? teaserDelay
      : Math.max(0, teaserDelay - performance.now());
    const timer = window.setTimeout(() => {
      window.sessionStorage.setItem(key, '1');
      setTeaserShown(true);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [headless, launcher, teaserDelay, tenantId, open, conversationLive]);

  // Start once, on the first open (also when `defaultOpen`). Headless: the app's UI starts it.
  useEffect(() => {
    if (headless || !open || started.current || state.status !== 'idle') return;
    started.current = true;
    void run(() => engine.start());
  });

  // Focus back to the launcher on close, only when focus went down with the panel: a sheet or
  // page the chat opened keeps it.
  useEffect(() => {
    if (!open && wasOpen.current) {
      const active = document.activeElement;
      if (!active || active === document.body) focusLauncher();
    }
    wasOpen.current = open;
  }, [open]);

  const preload = () => {
    if (!windowLoaded) void loadChatWindow();
  };
  const speaking = state.status === 'running';
  const teaserView =
    teaser && teaserShown
      ? {
          text: tt(teaser.text),
          onOpen: () => openFromTeaser(teaser.start),
          onDismiss: () => setTeaserShown(false),
        }
      : null;

  // A launcher mounted elsewhere (the framework's): it draws what this widget knows (busy, the
  // teaser). The teaser's click handler reads the latest render through a ref.
  const latestTeaser = useRef(teaserView);
  latestTeaser.current = teaserView;
  const teaserText = teaserView?.text ?? null;
  useEffect(() => {
    if (launcher) return;
    setChatbotLauncher({ busy });
    return () => setChatbotLauncher({ busy: false });
  }, [launcher, busy]);
  useEffect(() => {
    if (launcher || teaserText === null) return;
    setChatbotLauncher({
      teaser: {
        text: teaserText,
        onOpen: () => latestTeaser.current?.onOpen(),
        onDismiss: () => latestTeaser.current?.onDismiss(),
      },
    });
    return () => setChatbotLauncher({ teaser: null });
  }, [launcher, teaserText]);

  if (!mounted || headless) return null;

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
            entryRef.current ??= 'launcher';
            changeOpen(true);
          }}
        />
      ) : null}
      {windowLoaded ? (
        <Suspense fallback={null}>
          <ChatWindow
            engine={engine}
            state={state}
            tt={tt}
            tenant={config.tenant}
            open={open}
            panelId={panelId}
            onOpenChange={changeOpen}
            run={run}
            report={report}
            title={title}
            avatar={avatar}
            cards={cards}
            uploadImage={uploadImage}
            dictation={dictation}
            transcript={transcript}
            csat={csat}
            busy={busy}
          />
        </Suspense>
      ) : null}
    </>,
    document.body
  );
}
