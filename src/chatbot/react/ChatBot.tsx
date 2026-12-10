'use client';
// packages/features/ai/src/chatbot/react/ChatBot.tsx

/**
 * @fileoverview ChatBot (the app's bot, mounted by the framework)
 * @description The browser side of the app's bot (`appConfig.ai.chatbot`): it feeds the headless
 * store (`useChatbotStore`) and renders the panel; everything the visitor may use comes from the
 * server through the store. Loaded on intent by `ChatBotMount` (whose launcher is in the server
 * HTML). Once per page it configures the store from the app's host (`registerChatbotHost`: its
 * browser handlers, the hand-over e-mail as the `contact` handler) and the app (the callable
 * transport of the `ai` function, the visitor's language, the page). On every render it hands
 * the store the visitor's account id (`setUser`) and the window's state (`open` reads the
 * server's list, `close` starts the unread count). A browser capability's handler runs only on
 * the visitor's press, after the panel closed (every chat action closes it).
 *
 * The panel (`ChatWindow`, loaded on the first open) is portalled to `<body>`; phone: a
 * full-screen modal; wider: docked beside the page (navigation keeps it open). The host's teaser
 * (once per browser session, never once a conversation exists) is handed to the launcher;
 * clicked, it opens the panel and presses its `start` button. On screen when the panel opens, its
 * text is the conversation's first bot message, as the visitor read it, before the welcome (W8). `ui: 'headless'`: the store runs,
 * nothing renders (the app's UI uses `useChatbot`).
 *
 * @version 0.5.0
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

import { useAIConfig } from '@donotdev/core';
import type { Action, AIChatbotConfig } from '@donotdev/core';

import { CHAT_CONTACT } from '../store/types';
import type { ChatHint } from '../store/types';
import { createChatHandoff } from '../handoff';
import { getChatbotHostHook, getChatbotLauncher } from '../host';
import type { ChatbotHost } from '../host';
import { useChatbotStore } from '../store/store';
import { createCallableTransport } from '../store/transport';
import type { ChatLauncherTeaser } from './ChatLauncher';
import { defaultChatAvatar } from './ChatLauncher';
import { COMPACT_QUERY } from './helpers';
import { loadChatWindow } from './loadChatWindow';
import { useChatShell } from './shell';
import { useMediaMatch } from './useMediaMatch';
import { useChatbotUserId } from './visitor';

/** The panel's module, loaded on the first open. */
const ChatWindow = lazy(loadChatWindow);

// Client-only rendering: the panel is portalled to <body> (fixed on screen whatever the page's
// transforms or overflow), so nothing renders on the server and the hydrated tree always matches.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** `sessionStorage` key marking the teaser as already shown (one bot per app). */
const TEASER_STORAGE_KEY = 'dndev-chatbot-teaser';

/** Default header text. */
const DEFAULT_TITLE = 'ai:chatbot.defaults.title';

/** What the launcher (`ChatBotMount`) takes from the running bot. */
export interface ChatBotProps {
  /** The teaser bubble to draw above the launcher, or null. */
  onTeaser: (teaser: ChatLauncherTeaser | null) => void;
  /** The real panel is on screen: the launcher's placeholder panel gives way to it. */
  onPanelMounted: (mounted: boolean) => void;
}

/** The running bot of `config`: the store fed, the panel rendered from it. */
function ChatBotRuntime({
  config,
  onTeaser,
  onPanelMounted,
}: ChatBotProps & { config: AIChatbotConfig }) {
  const shell = useChatShell();
  const { t, language } = shell.useTranslation('ai');
  // Registered before the first render (module load): the same hook for the whole mount.
  const [useHost] = useState(getChatbotHostHook);
  const host = useHost();
  const userId = useChatbotUserId();
  const open = shell.useOpen();
  const store = useChatbotStore;

  // What the store's services read when called: the latest render's.
  const latest = useRef<{ host: ChatbotHost; language: string; t: typeof t }>({
    host,
    language,
    t,
  });
  latest.current = { host, language, t };

  // Configured once per page, before any effect (the services read `latest`).
  useState(() => {
    const handoff = (args: Readonly<Record<string, unknown>>) => {
      const given = latest.current.host.handoff;
      if (!given) throw new Error('[ChatBot] no hand-over e-mail: give `handoff` in the chatbot host');
      createChatHandoff(given, latest.current.t, () => store.getState().contextId)(args);
    };
    store.getState().configure({
      transport: createCallableTransport(),
      language: () => latest.current.language,
      context: () => ({ page: window.location.pathname }),
      browser: (name) => {
        const handler =
          latest.current.host.browser?.[name] ?? (name === CHAT_CONTACT ? handoff : undefined);
        if (!handler) return undefined;
        // every chat action closes the panel (the page it opens takes the visitor)
        return (args) => {
          shell.setOpen(false);
          handler(args);
        };
      },
    });
    return null;
  });

  // The visitor's account (undefined while the session loads).
  useEffect(() => {
    if (userId !== undefined) void store.getState().setUser(userId);
  }, [userId, store]);

  // The window: open reads the server's list (with the hint the visitor saw, its buttons
  // included, then presses a teaser's start), close starts the unread count.
  const pendingStart = useRef<Action | null>(null);
  /** The teaser (text, buttons titled) while it is on screen: the hint the conversation opens with (W8). */
  const hint = useRef<ChatHint | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const seen = hint.current ?? undefined;
      hint.current = null;
      void store
        .getState()
        .open(seen)
        .then(() => {
          const start = pendingStart.current;
          pendingStart.current = null;
          if (start) void store.getState().choose({ kind: 'action', action: start });
        });
    } else if (wasOpen.current) {
      wasOpen.current = false;
      store.getState().close();
    }
  }, [open, store]);

  // A language change reads the list again in the open window (closed, the next open does): a
  // welcome the visitor has not answered follows it (the store's `acted` rule).
  const listLanguage = useRef(language);
  useEffect(() => {
    if (listLanguage.current === language) return;
    listLanguage.current = language;
    if (open) void store.getState().open();
  }, [language, open, store]);

  const headless = config.ui === 'headless';
  const {
    title = DEFAULT_TITLE,
    teaser,
    defaultOpen = false,
    dictation = true,
    transcript = false,
  } = host.widget ?? {};

  // `defaultOpen`: open once, on mount.
  useEffect(() => {
    if (defaultOpen && !headless) shell.setOpen(true);
  }, [defaultOpen, headless, shell]);

  // Docked beside the page (not the phone's full-screen panel): the host keeps it open on navigation.
  const compact = useMediaMatch(COMPACT_QUERY);
  useEffect(() => {
    shell.setDocked(!compact);
  }, [compact, shell]);

  // Teaser: once per browser session, never once a conversation exists; the delay counts from the page load.
  const [teaserShown, setTeaserShown] = useState(false);
  const conversationLive = useChatbotStore((s) => s.messages.length > 0);
  const teaserDelay = teaser?.delayMs;
  useEffect(() => {
    if (headless || teaserDelay === undefined || open || conversationLive) return;
    if (window.sessionStorage.getItem(TEASER_STORAGE_KEY) !== null) return;
    const timer = window.setTimeout(
      () => {
        window.sessionStorage.setItem(TEASER_STORAGE_KEY, '1');
        setTeaserShown(true);
      },
      Math.max(0, teaserDelay - performance.now())
    );
    return () => window.clearTimeout(timer);
  }, [headless, teaserDelay, open, conversationLive]);
  if (open && teaserShown) setTeaserShown(false);

  const teaserText = teaser && teaserShown ? t(teaser.text) : null;
  if (!open)
    hint.current =
      teaserText === null
        ? null
        : {
            text: teaserText,
            ...(teaser?.actions
              ? {
                  actions: teaser.actions.map((a) =>
                    a.title ? { ...a, title: t(a.title) } : a
                  ),
                }
              : {}),
          };
  const teaserStart = useRef(teaser?.start);
  teaserStart.current = teaser?.start;
  useEffect(() => {
    if (teaserText === null) return onTeaser(null);
    onTeaser({
      text: teaserText,
      onOpen: () => {
        pendingStart.current = teaserStart.current ?? null;
        shell.setOpen(true);
      },
      onDismiss: () => setTeaserShown(false),
    });
    return () => onTeaser(null);
  }, [teaserText, onTeaser, shell]);

  // The panel's module loads on the first open and stays mounted.
  const [windowLoaded, setWindowLoaded] = useState(open);
  if (open && !windowLoaded) setWindowLoaded(true);
  const panelId = `chatbot-panel-${useId()}`;
  const mounted = useSyncExternalStore(subscribeNever, onClient, onServer);

  if (!mounted || headless || !windowLoaded) return null;
  return createPortal(
    <Suspense fallback={null}>
      <ChatWindow
        open={open}
        panelId={panelId}
        onOpenChange={(next) => shell.setOpen(next)}
        onMounted={onPanelMounted}
        title={title}
        avatar={getChatbotLauncher().avatar ?? defaultChatAvatar}
        cards={host.cards}
        steps={host.steps}
        dictation={dictation}
        transcript={transcript}
      />
    </Suspense>,
    document.body
  );
}

/**
 * The app's bot, from `appConfig.ai.chatbot` (the framework mounts it through `ChatBotMount`; an
 * app never renders it itself). Renders nothing without that entry or with `ui: 'none'`.
 *
 * @param props - What the launcher takes from the running bot
 * @returns The panel, or nothing
 */
export function ChatBot(props: ChatBotProps) {
  const config = useAIConfig()?.chatbot;
  if (!config || config.ui === 'none') return null;
  return <ChatBotRuntime config={config} {...props} />;
}
