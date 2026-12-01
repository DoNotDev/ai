'use client';
// packages/features/ai/src/chatbot/react/ChatWidget.tsx

/**
 * @fileoverview ChatWidget
 * @description Web renderer of the decision-tree chat engine for one tenant (a published bot's
 * tenant, see `ChatBot`, or a code-defined one): a launcher avatar opens a WhatsApp-like chat panel
 * (the title in the header says it is the bot). The page bundle carries the launcher, the
 * engine and the teaser; the panel (`ChatWindow`) loads on the first open (`React.lazy`).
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
import { Bot, MessageCircleMore } from 'lucide-react';

import { Button, VisuallyHidden } from '@donotdev/components';

import type { ChatEntry, ChatText, ChatTurnRecord } from '@donotdev/core';

import type { ChatActionHandler } from '../types';
import { useChatbot } from '../useChatbot';
import { COMPACT_QUERY } from './helpers';
import { useChatShell } from './shell';
import type { ChatShell } from './shell';
import type { ChatAvatar, ChatWidgetProps } from './types';
import { useChatEngine } from './useChatEngine';
import { useMediaMatch } from './useMediaMatch';

/** The panel's module, loaded on the first open (or when the visitor points at the launcher). */
const loadWindow = () => import('./ChatWindow');
const ChatWindow = lazy(loadWindow);

// Client-only rendering: the launcher and panel are portalled to <body> (fixed on screen
// whatever the page's transforms or overflow), so nothing renders on the server and the
// hydrated tree always matches.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** `sessionStorage` key prefix (+ tenant id) marking the teaser as already shown. */
const TEASER_STORAGE_PREFIX = 'dndev-chatbot-teaser:';


/**
 * Launcher corner, in a bottom-end `Floating` (its offsets, header layer, and the C43 focus
 * reservation: a focused page element never hides under the launcher). The teaser bubble sits
 * above the launcher, never wider than a compact panel nor than Floating allows.
 */
const dockStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: 'var(--gap-sm)',
  maxInlineSize:
    'min(var(--panel-width-sm), calc(100% - var(--sidebar-width, 0px) - 2 * var(--floating-control-fixed-gutter)))',
} as const;

/**
 * Teaser: a chat bubble in an accent tint (`--chat-teaser`: read at a glance as the assistant
 * speaking, not page content; owner 2026-12-01), lifted off the page by `--shadow-md`, whose
 * square bottom-end corner and nib point at the launcher under it.
 */
const teaserStyle = {
  position: 'relative',
  display: 'flex',
  alignItems: 'flex-start',
  maxWidth: '100%',
  marginBlockEnd: 'var(--gap-sm)',
  borderRadius: 'var(--radius-floating)',
  borderEndEndRadius: 'var(--radius-none)',
  background: 'var(--chat-teaser)',
  color: 'var(--card-foreground)',
  boxShadow: 'var(--shadow-md)',
} as const;

/** The nib under the teaser's square corner, toward the launcher (logical borders: mirrors in RTL). */
const teaserNibStyle = {
  position: 'absolute',
  insetBlockStart: '100%',
  insetInlineEnd: 0,
  width: 0,
  height: 0,
  borderBlockStart: 'var(--gap-sm) solid var(--chat-teaser)',
  borderInlineStart: 'var(--gap-sm) solid transparent',
  pointerEvents: 'none',
} as const;

/** The bubble text is the button: its label wraps (Button `wrap`) and takes the bubble's width. */
const teaserTextStyle = {
  flex: '1 1 auto',
  minWidth: 0,
  height: 'auto',
  justifyContent: 'flex-start',
  textAlign: 'start',
  paddingBlock: 'var(--gap-sm)',
  paddingInlineStart: 'var(--gap-md)',
  paddingInlineEnd: 0,
  borderRadius: 'inherit',
} as const;

/** The teaser's close: as small as the chat header's icon buttons. */
const teaserCloseStyle = {
  width: 'calc(0.75 * var(--touch-target))',
  height: 'calc(0.75 * var(--touch-target))',
  minHeight: 0,
  padding: 0,
  flex: '0 0 auto',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
} as const;

const launcherStyle = {
  padding: 0,
  borderRadius: 'var(--radius-full)',
  height: 'auto',
  minHeight: 0,
  lineHeight: 0,
} as const;

/** Unread count on the launcher's top end corner. */
const unreadStyle = {
  position: 'absolute',
  insetBlockStart: 0,
  insetInlineEnd: 0,
  minWidth: 'var(--icon-md)',
  height: 'var(--icon-md)',
  paddingInline: 'calc(var(--gap-sm) / 2)',
  borderRadius: 'var(--radius-full)',
  background: 'var(--destructive)',
  color: 'var(--destructive-foreground)',
  fontSize: 'var(--font-size-xs)',
  fontWeight: 'var(--font-weight-semibold)',
  lineHeight: 'var(--icon-md)',
  textAlign: 'center',
  pointerEvents: 'none',
} as const;

/**
 * Chat cue on the launcher's bottom-start corner (the unread count has the top-end one): a speech
 * bubble with "…" (`--accent`, its dots `--accent-foreground`), so an avatar alone still reads as
 * "open a chat". Decorative: the launcher's label names it.
 * Scales with the launcher (28 %), never under an icon.
 */
const chatCueStyle = {
  position: 'absolute',
  insetBlockEnd: 0,
  insetInlineStart: 0,
  width: 'max(var(--icon-md), 28%)',
  aspectRatio: '1',
  borderRadius: 'var(--radius-full)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--accent)',
  color: 'var(--accent-foreground)',
  border: 'var(--border-width) solid var(--background)',
  boxShadow: 'var(--shadow-sm)',
  pointerEvents: 'none',
} as const;

/** Busy launcher: the cue's "…" as three small bouncing dots (the framework's `bounce` keyframes). */
const busyDotsStyle = { display: 'inline-flex', gap: '8%' } as const;
const busyDotBase = {
  width: 'calc(var(--gap-sm) / 3)',
  height: 'calc(var(--gap-sm) / 3)',
  borderRadius: 'var(--radius-full)',
  background: 'currentColor',
  animation: 'bounce 1.2s var(--ease-in-out) infinite',
} as const;
const BUSY_DOTS = [
  busyDotBase,
  { ...busyDotBase, animationDelay: '0.15s' },
  { ...busyDotBase, animationDelay: '0.3s' },
] as const;

/**
 * Round, lifted off the page (`--chat-launcher-shadow`, the page's text runs behind it); a mouse
 * pointing at it raises it (`--chat-launcher-shadow-hover`, 2px up): the hover feedback of a
 * floating button. Own tokens: a theme with near-invisible soft card shadows still shows the
 * launcher above the page (owner 2026-12-01, C20). Reduced motion: the global rule drops the
 * transition, the lift then snaps.
 */
const launcherWrapStyle = {
  position: 'relative',
  display: 'inline-flex',
  borderRadius: 'var(--radius-full)',
  boxShadow: 'var(--chat-launcher-shadow)',
  transition:
    'box-shadow var(--dur-fast) var(--ease-in-out), transform var(--dur-fast) var(--ease-in-out)',
} as const;
const launcherWrapHoverStyle = {
  ...launcherWrapStyle,
  boxShadow: 'var(--chat-launcher-shadow-hover)',
  transform: 'translateY(-2px)',
} as const;

/** Default header and launcher texts (the `ai` namespace, quoted from the tenant's). */
const DEFAULT_TITLE: ChatText = { key: 'ai:chatbot.defaults.title' };
const DEFAULT_LAUNCHER: ChatText = { key: 'ai:chatbot.defaults.launcher' };

const defaultAvatarStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  background: 'var(--primary)',
  color: 'var(--primary-foreground)',
} as const;
const defaultLauncherAvatarStyle = {
  ...defaultAvatarStyle,
  width: 'var(--size-avatar-lg, 3.5rem)',
  height: 'var(--size-avatar-lg, 3.5rem)',
} as const;
const defaultHeaderAvatarStyle = {
  ...defaultAvatarStyle,
  width: 'var(--icon-lg)',
  height: 'var(--icon-lg)',
} as const;

/** The framework's avatar: the bot icon on the theme's primary color (decorative). */
const defaultAvatar: ChatAvatar = ({ placement }) => (
  <span
    aria-hidden="true"
    style={
      placement === 'launcher'
        ? defaultLauncherAvatarStyle
        : defaultHeaderAvatarStyle
    }
  >
    <Bot size="60%" />
  </span>
);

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
 * - The panel (`ChatWindow`) loads on the first open: only the launcher is in the page bundle.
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
  avatar = defaultAvatar,
  launcherLabel = DEFAULT_LAUNCHER,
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
        entry: entryRef.current ?? 'link',
        device: window.matchMedia(COMPACT_QUERY).matches ? 'phone' : 'desktop',
      }),
  });
  const { t } = shell.useTranslation('ai');
  const { Dock } = shell;

  const open = shell.useOpen();
  const [teaserShown, setTeaserShown] = useState(false);
  // The panel's module loads on the first open and stays mounted (the conversation lives in the engine).
  const [windowLoaded, setWindowLoaded] = useState(open);
  if (open && !windowLoaded) setWindowLoaded(true);

  const panelId = `chatbot-panel-${useId()}`;
  const mounted = useSyncExternalStore(subscribeNever, onClient, onServer);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const [launcherHovered, setLauncherHovered] = useState(false);
  // The launcher hides while the panel is open (no pointer leave): it comes back at rest.
  if (open && launcherHovered) setLauncherHovered(false);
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
  const conversationLive = state.status !== 'idle';
  const teaserDelay = teaser?.delayMs;
  const tenantId = config.tenant.id;
  useEffect(() => {
    if (headless || teaserDelay === undefined || open || conversationLive)
      return;
    const key = `${TEASER_STORAGE_PREFIX}${tenantId}`;
    if (window.sessionStorage.getItem(key) !== null) return;
    const timer = window.setTimeout(() => {
      window.sessionStorage.setItem(key, '1');
      setTeaserShown(true);
    }, teaserDelay);
    return () => window.clearTimeout(timer);
  }, [headless, teaserDelay, tenantId, open, conversationLive]);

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
      if (!active || active === document.body) launcherRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  const preload = () => {
    if (!windowLoaded) void loadWindow();
  };
  const speaking = state.status === 'running';

  if (!mounted || headless) return null;

  return createPortal(
    <>
      {open ? null : (
        <Dock style={dockStyle}>
          {teaser && teaserShown ? (
            <div style={teaserStyle}>
              <span style={teaserNibStyle} aria-hidden="true" />
              <Button
                variant="ghost"
                wrap
                style={teaserTextStyle}
                aria-controls={panelId}
                onPointerEnter={preload}
                onFocus={preload}
                onClick={() => openFromTeaser(teaser.start)}
              >
                {tt(teaser.text)}
              </Button>
              <Button
                variant="ghost"
                intent="cancel"
                display="full"
                style={teaserCloseStyle}
                aria-label={t('chatbot.dismissTeaser')}
                onClick={() => setTeaserShown(false)}
              />
            </div>
          ) : null}
          <span
            style={launcherHovered ? launcherWrapHoverStyle : launcherWrapStyle}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') setLauncherHovered(true);
            }}
            onPointerLeave={() => setLauncherHovered(false)}
          >
            <Button
              ref={launcherRef}
              variant="ghost"
              aria-expanded={open}
              aria-controls={panelId}
              aria-busy={busy || undefined}
              disabled={busy}
              aria-label={
                unread > 0
                  ? `${tt(launcherLabel)} (${t('chatbot.unread', { count: unread })})`
                  : tt(launcherLabel)
              }
              style={launcherStyle}
              onPointerEnter={preload}
              onFocus={preload}
              onClick={() => {
                if (!open) entryRef.current ??= 'launcher';
                changeOpen(!open);
              }}
            >
              {avatar({ speaking, open, placement: 'launcher' })}
            </Button>
            <span style={chatCueStyle} aria-hidden="true">
              {busy ? (
                <span style={busyDotsStyle}>
                  {BUSY_DOTS.map((dot, index) => (
                    <span key={index} style={dot} />
                  ))}
                </span>
              ) : (
                <MessageCircleMore size="58%" strokeWidth={2.25} />
              )}
            </span>
            {busy ? <VisuallyHidden>{t('chatbot.busy')}</VisuallyHidden> : null}
            {unread > 0 ? (
              <span style={unreadStyle} aria-hidden="true">
                {unread > 9 ? '9+' : unread}
              </span>
            ) : null}
          </span>
        </Dock>
      )}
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
