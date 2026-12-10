'use client';
// packages/features/ai/src/chatbot/ChatBotMount.tsx

/**
 * @fileoverview ChatBotMount (the framework's mount of the bot)
 * @description What `@donotdev/ui` layouts render for `appConfig.ai.chatbot`. The launcher (its
 * markup, position, avatar, accessible name and idle motion) is plain page code: in the server
 * HTML and in the hydration pass, same output on both, no Suspense boundary, no pop-in. The bot
 * itself (`ChatBot`: the store fed from the app's host, the panel) is a separate
 * chunk loaded on intent: a tap, `openChat()` from anywhere, or, as a prefetch only, the
 * pointer, a press or focus reaching the launcher. `ui: 'headless'` has no launcher and loads the
 * bot at once (the app's own UI needs the store fed). Between the tap and the real panel the
 * launcher shows a placeholder panel of the same frame and size: nothing jumps when the panel
 * takes over. Light on purpose: the page bundle carries this file, the launcher and the headless
 * store, never the panel. The placeholder panel shows the bot's typing dots where the window draws
 * them (owner rule 2026-12-10: the dots or the final message, nothing in between); the window
 * replaces it before its first paint.
 *
 * @version 0.2.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { Suspense, lazy, useEffect, useId, useState } from 'react';
import type { ComponentType } from 'react';

import { FEATURE_STATUS, handleError, useAIConfig } from '@donotdev/core';

import { getChatbotLauncher } from './host';
import {
  ChatLauncher,
  DEFAULT_LAUNCHER_LABEL,
  defaultChatAvatar,
} from './react/ChatLauncher';
import type { ChatLauncherTeaser } from './react/ChatLauncher';
import type { ChatBotProps } from './react/ChatBot';
import { ChatPanelShell } from './react/ChatPanelShell';
import { loadChatWindow } from './react/loadChatWindow';
import { useChatShell } from './react/shell';
import { useChatbotStore } from './store/store';
import { useChatbot } from './useChatbot';

/** The bot's chunk (store feeding, host, panel): loaded on intent. */
const loadBot = () => import('./react/ChatBot');

/** What the lazy bot takes: the launcher's callbacks, and `onFailed` when its chunk did not load. */
type LazyBotProps = ChatBotProps & { onFailed: () => void };

/** A bot whose chunk failed to load: reports it once mounted (the launcher goes away). */
function FailedBot({ onFailed }: LazyBotProps) {
  useEffect(onFailed, [onFailed]);
  return null;
}

/** Loads the bot's chunk; a failed load is reported and the launcher goes away. */
const LazyChatBot = lazy(
  (): Promise<{ default: ComponentType<LazyBotProps> }> =>
    loadBot()
      .then((m) => ({ default: m.ChatBot }))
      .catch((error: unknown) => {
        handleError(error, { userMessage: 'Chatbot: the bot failed to load' });
        return { default: FailedBot };
      })
);

/** Warms the bot's chunk and the panel's. */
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

  const [chunkFailed, setChunkFailed] = useState(false);
  const [teaser, setTeaser] = useState<ChatLauncherTeaser | null>(null);
  const [panelMounted, setPanelMounted] = useState(false);
  // The launcher's own states, from the store (the API's `loading` is the window's): the bot works
  // (it speaks), or the list reloads after a user change (it waits).
  const working = useChatbotStore((s) => s.busy);
  const reloading = useChatbotStore((s) => s.reloading);
  const unread = useChatbot('unread');
  // Its chunk did not load, or the server's list could not be read for this visitor.
  const status = useChatbot('status');
  const failed = chunkFailed || status === FEATURE_STATUS.ERROR;

  // The bot cannot run (the cause is logged once): an open panel closes, the launcher goes away.
  useEffect(() => {
    if (failed && open) shell.setOpen(false);
  }, [failed, open, shell]);

  const press = () => {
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
        label={t(label)}
        speaking={working && !reloading}
        busy={reloading}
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
          <LazyChatBot
            onTeaser={setTeaser}
            onPanelMounted={setPanelMounted}
            onFailed={() => setChunkFailed(true)}
          />
        </Suspense>
      ) : null}
    </>
  );
}

const noop = () => {};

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
        <LazyChatBot onTeaser={noop} onPanelMounted={noop} onFailed={noop} />
      </Suspense>
    );
  }
  return <ChatBotLauncher />;
}
