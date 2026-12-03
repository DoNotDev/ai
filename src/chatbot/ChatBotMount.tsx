'use client';
// packages/features/ai/src/chatbot/ChatBotMount.tsx

/**
 * @fileoverview ChatBotMount (the framework's mount of the bot)
 * @description What `@donotdev/ui` layouts render for `appConfig.ai.chatbot`. The launcher (its
 * markup, position, avatar, accessible name and idle motion) is plain page code: in the server
 * HTML and in the hydration pass, same output on both, no Suspense boundary, no pop-in. The bot
 * itself (`ChatBot`: engine, the visitor's release, the app's host, the panel) is a separate
 * chunk loaded on intent: a tap, `openChat()` from anywhere, or, as a prefetch only, the
 * pointer, a press or focus reaching the launcher. `ui: 'headless'` has no launcher and loads the
 * bot at once (the app's own UI needs the engine). Between the tap and the real panel the
 * launcher shows a placeholder panel of the same frame and size: nothing jumps when the panel
 * takes over. Light on purpose: the page bundle carries this file and the launcher, never the
 * engine, markdown or the panel.
 *
 * @version 0.1.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { Suspense, lazy, useEffect, useId, useState } from 'react';

import { handleError, useAIConfig } from '@donotdev/core';

import { getChatbotLauncher } from './host';
import {
  ChatLauncher,
  DEFAULT_LAUNCHER_LABEL,
  defaultChatAvatar,
} from './react/ChatLauncher';
import { ChatPanelShell } from './react/ChatPanelShell';
import { translateChatText } from './react/helpers';
import { loadChatWindow } from './react/loadChatWindow';
import { useChatShell } from './react/shell';
import {
  setChatbotLauncher,
  setChatbotRuntime,
  useChatbot,
  useChatbotStore,
} from './useChatbot';

/** The bot's chunk (engine, release read, host, panel): loaded on intent. */
const loadBot = () => import('./react/ChatBot');

/** Loads the bot's chunk; a failed load is reported and the bot is `failed` (nothing mounts). */
const LazyChatBot = lazy(() =>
  loadBot()
    .then((m) => ({ default: m.ChatBot }))
    .catch((error: unknown): { default: () => null } => {
      handleError(error, { userMessage: 'Chatbot: the bot failed to load' });
      setChatbotRuntime('failed');
      return { default: () => null };
    })
);

/** Warms the bot's chunk and the panel's (no mount, no network read of the release). */
const prefetch = () => {
  void loadBot();
  void loadChatWindow();
};

/** The launcher, and the bot once wanted. */
function ChatBotLauncher() {
  const shell = useChatShell();
  const { t } = shell.useTranslation('ai');
  const open = shell.useOpen();
  const panelId = `chatbot-panel-${useId()}`;
  const { avatar = defaultChatAvatar, label = DEFAULT_LAUNCHER_LABEL, preloadAfterMs } =
    getChatbotLauncher();

  // Intent: the panel is open (a tap, or `openChat()` from anywhere) or the app asked for an early load.
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  useEffect(() => {
    if (preloadAfterMs === undefined) return;
    const timer = window.setTimeout(
      () => setWanted(true),
      Math.max(0, preloadAfterMs - performance.now())
    );
    return () => window.clearTimeout(timer);
  }, [preloadAfterMs]);

  const failed = useChatbotStore((state) => state.runtime === 'failed');
  const busy = useChatbotStore((state) => state.busy);
  const teaser = useChatbotStore((state) => state.teaser);
  const panelMounted = useChatbotStore((state) => state.panelMounted);
  const speaking = useChatbotStore(
    (state) => state.conversation?.status === 'running'
  );
  const unread = useChatbot('unread');

  // The bot cannot run (the cause is logged once): an open panel closes, the launcher goes away.
  useEffect(() => {
    if (failed && open) shell.setOpen(false);
  }, [failed, open, shell]);

  const press = () => {
    setChatbotLauncher({ entry: useChatbotStore.getState().entry ?? 'launcher' });
    shell.setOpen(true);
    prefetch();
  };

  let visible = null;
  if (!failed) {
    visible = open ? (
      panelMounted ? null : (
        <ChatPanelShell
          avatar={avatar}
          panelId={panelId}
          onClose={() => shell.setOpen(false)}
        />
      )
    ) : (
      <ChatLauncher
        avatar={avatar}
        label={translateChatText((key, options) => t(key, options), label)}
        speaking={speaking}
        busy={busy}
        unread={unread}
        open={open}
        teaser={teaser}
        panelId={panelId}
        onIntent={prefetch}
        onPress={press}
      />
    );
  }
  return (
    <>
      {visible}
      {wanted ? (
        <Suspense fallback={null}>
          <LazyChatBot />
        </Suspense>
      ) : null}
    </>
  );
}

/**
 * The app's bot, mounted by the framework layouts (Vite `RootLayout`, Next `NextJsAppProviders`).
 * Renders nothing, and loads nothing, without `appConfig.ai.chatbot` or with `ui: 'none'`;
 * `ui: 'headless'` loads the bot at once and renders no launcher; else the launcher (server
 * HTML) and, on intent, the bot.
 *
 * @returns The launcher (and the bot once wanted), or nothing
 */
export function ChatBotMount() {
  const config = useAIConfig()?.chatbot;
  if (!config || config.ui === 'none') return null;
  if (config.ui === 'headless') {
    return (
      <Suspense fallback={null}>
        <LazyChatBot />
      </Suspense>
    );
  }
  return <ChatBotLauncher />;
}
