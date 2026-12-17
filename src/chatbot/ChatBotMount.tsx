'use client';
// packages/features/ai/src/chatbot/ChatBotMount.tsx

/**
 * @fileoverview ChatBotMount (the framework's mount of the bot)
 * @description What `@donotdev/ui` layouts render for `appConfig.ai.chatbot`, in the order the
 * owner set (2026-12-16; guideline CHATBOT.md, "How the widget loads"):
 * 1. Nothing while the page loads: no launcher in the server HTML, no request. After the page's
 *    `load` event, once the browser is idle, the bot's code loads: the bot (`ChatBot`: the store
 *    fed from the app's host), the window and its placeholder.
 * 2. Then the bot runs (it reads the server's list in the background) and the launcher shows: a
 *    launcher on screen always works.
 * 3. A press opens the window in the same render. Until the server's first list answered, the
 *    placeholder panel (same frame and size, the bot's typing dots where the window draws them;
 *    owner rule 2026-12-10: the dots or the final message, nothing in between) stands for it.
 *
 * `openChat()` / `startChat()` from the page before that loads the bot at once. `ui: 'headless'`
 * has no launcher and loads the bot at once (the app's own UI needs the store fed). A list the
 * server did not answer keeps the launcher: the window says the assistant is unavailable, with a
 * retry (owner 2026-12-15); only a bot whose code failed to load shows no launcher.
 *
 * Light on purpose: the page bundle carries this file, the launcher and the registry
 * (`runtime.ts`), never the store, its steps, the panel or its frame (`chatBotMountImports.test.ts`
 * asserts the import graph).
 *
 * @version 0.5.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { Suspense, useEffect, useId, useState } from 'react';
import type { ComponentType } from 'react';

import { onIdle, preloadableLazy } from '@donotdev/components';
import { handleError, useAIConfig } from '@donotdev/core';

import { getChatbotLauncher } from './host';
import {
  ChatLauncher,
  DEFAULT_LAUNCHER_LABEL,
  defaultChatAvatar,
} from './react/ChatLauncher';
import type { ChatLauncherTeaser } from './react/ChatLauncher';
import type { ChatBotProps } from './react/ChatBot';
import { LazyChatPanelShell, LazyChatWindow } from './react/LazyChatWindow';
import { useChatShell } from './react/shell';
import { useChatbotRuntime } from './runtime';
import { useChatbot } from './useChatbot';

/** What the lazy bot takes: the launcher's callbacks, and `onFailed` when its chunk did not load. */
type LazyBotProps = ChatBotProps & { onFailed: () => void };

/** A bot whose chunk failed to load: reports it once mounted (the launcher goes away). */
function FailedBot({ onFailed }: LazyBotProps) {
  useEffect(onFailed, [onFailed]);
  return null;
}

/** Loads the bot's chunk; a failed load is reported and the launcher goes away. */
const LazyChatBot = preloadableLazy(
  (): Promise<{ default: ComponentType<LazyBotProps> }> =>
    import('./react/ChatBot')
      .then((m) => ({ default: m.ChatBot }))
      .catch((error: unknown) => {
        handleError(error, { userMessage: 'Chatbot: the bot failed to load' });
        return { default: FailedBot };
      })
);

/** Loads the bot (with its store), the window and its placeholder: all a press needs. */
const loadBot = () =>
  Promise.all([LazyChatBot.preload(), LazyChatWindow.preload(), LazyChatPanelShell.preload()]);

/**
 * Runs `callback` once the page is done loading (its `load` event) and the browser is idle.
 *
 * @returns Cancels it (an effect's cleanup)
 */
function afterPageLoad(callback: () => void): () => void {
  if (document.readyState === 'complete') return onIdle(callback);
  let cancel = () => {};
  const loaded = () => {
    cancel = onIdle(callback);
  };
  window.addEventListener('load', loaded, { once: true });
  return () => {
    window.removeEventListener('load', loaded);
    cancel();
  };
}

/** The bot, loaded after the page (or when the page opens the chat), and its launcher once it works. */
function ChatBotLauncher() {
  const shell = useChatShell();
  const { t } = shell.useTranslation('ai');
  const open = shell.useOpen();
  const panelId = `chatbot-panel-${useId()}`;
  const { avatar = defaultChatAvatar, label = DEFAULT_LAUNCHER_LABEL } = getChatbotLauncher();

  // The bot runs once the page is done loading, or at once when the page opens the chat before.
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  useEffect(() => afterPageLoad(() => setWanted(true)), []);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (wanted) void loadBot().then(() => setLoaded(true));
  }, [wanted]);

  const [chunkFailed, setChunkFailed] = useState(false);
  const [teaser, setTeaser] = useState<ChatLauncherTeaser | null>(null);
  const [panelMounted, setPanelMounted] = useState(false);
  // The launcher's own states, from the store (the API's `loading` is the window's): the bot works
  // (it speaks; the first list, read in the background, is no answer to anyone), or the list
  // reloads after a user change (it waits).
  const speaking = useChatbotRuntime((rt) => {
    const state = rt?.store.getState();
    return state !== undefined && state.busy && state.list !== null && !state.reloading;
  });
  const reloading = useChatbotRuntime((rt) => rt?.store.getState().reloading ?? false);
  const unread = useChatbot('unread');

  // The bot's chunk did not load (the cause is logged once): an open panel closes, the launcher
  // goes away. A list the server did not answer is the window's own state (the assistant
  // unavailable, with a retry): the launcher stays.
  useEffect(() => {
    if (chunkFailed && open) shell.setOpen(false);
  }, [chunkFailed, open, shell]);

  let visible = null;
  if (open && !chunkFailed && !panelMounted) {
    // Opened by the page before its code is in (`openChat()`): nothing until then.
    visible = (
      <Suspense fallback={null}>
        <LazyChatPanelShell
          avatar={avatar}
          panelId={panelId}
          onClose={() => shell.setOpen(false)}
        />
      </Suspense>
    );
  } else if (!open && !chunkFailed && loaded) {
    visible = (
      <ChatLauncher
        avatar={avatar}
        label={t(label)}
        speaking={speaking}
        busy={reloading}
        unread={unread}
        open={open}
        teaser={teaser}
        panelId={panelId}
        onPress={() => shell.setOpen(true)}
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
 * `ui: 'headless'` loads the bot at once and renders no launcher; else the bot loads after the
 * page, then its launcher shows.
 *
 * @returns The bot and its launcher, or nothing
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
