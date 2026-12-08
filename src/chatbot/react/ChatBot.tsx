'use client';
// packages/features/ai/src/chatbot/react/ChatBot.tsx

/**
 * @fileoverview ChatBot (the published bot, SSOT component)
 * @description The bot of the app, from its config: `appConfig.ai.chatbot` names the bot; the
 * framework mounts the bot on every page (`ChatBotMount`: the launcher in the server HTML, this
 * runtime loaded on intent, `@donotdev/ui` layouts). It reads the
 * audiences the visitor reaches (the bot's `contract.audiences` rules checked with
 * `can.navigate`, `@donotdev/auth` when installed; without it every visitor is `public`), the
 * app's registered host (`registerChatbotHost`), and the visitor's release through the CRUD
 * layer (the cut of the highest level they reach in the latest version, their language: read in
 * the browser once the session is known, never during the server render, so a prerendered or
 * cached page never carries a stale release; row-level security serves only the rows whose rule
 * they pass); checks the host against the
 * release's contract; renders the widget (or only runs the engine: `ui: 'headless'`). The bot
 * lives in its store (`useChatbotStore`, `botRuntime.ts`): this component hands it React's
 * inputs once per render (`feedChatbot`: config, session, host, the release rows read) and
 * renders from it; the engine is created and opened once per visitor, release and reload, never
 * per mount (the layouts' remount at a sign-in reopens nothing). Turns are saved in batches through CRUD creates (unconfirmed ones wait in the store's
 * stash, shared by the browser's tabs, for the next page; each visitor bubble shows its tick once
 * its turn is saved); typed text goes to the app's route function when the release lets the
 * visitor type (free text, a `prompt` step, or a `propose` step, whose searches go to the app's
 * proposals function `chatbot-propose`). Conversations (owner 2026-12-07 and 2026-12-08,
 * CHATBOT.md section 10): a signed-in visitor's live on the server only (their latest one
 * continues on any device, with the new release's welcome when their audience changed; History
 * lists the past ones; a sign-in saves the queued turns, claims the guest conversation through `chatbot-claim`,
 * clears its copy and continues it with the new release's welcome below); a guest's lives in the
 * browser (the store's `localStorage` part, every tab, cleared 30 minutes after its last turn).
 * The header's New saves the queued turns, then restarts (turns are kept). The contract's
 * first hand-over action (`handoff`) is what the engine's one hand-over step runs (`@contact`,
 * `contactAction`), on a press of a hand-over button (a tree reply to `@contact`, or the one an
 * out-of-scope message, the reserved `contact` intent, a blocked visitor or a missing step
 * offers). The app's name (`appConfig.app.name`) is the `{{app}}`
 * live value of every bot text.
 *
 * Failure is graceful: off (no config) or `ui: 'none'`, nothing renders; on but failing (no
 * release, a failed read, a host that does not implement the contract), nothing renders, the
 * page is unaffected, the real cause is logged once (`handleError`) and the bot's status is
 * `error` (`useChatbot('status')`).
 *
 * @version 0.4.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useState, useSyncExternalStore } from 'react';

import { useAIConfig, useAppConfig } from '@donotdev/core';
import type { AIChatbotConfig } from '@donotdev/core';
import { useCrudList } from '@donotdev/crud';

import { chatbotReleaseEntity } from '../../entities';
import { chatVisitorAudiences } from '../audience';
import { getChatbotHostHook, getChatbotLauncher } from '../host';
import { chatReleaseQuery } from '../storage';
import { useChatbotStore } from '../useChatbot';
import { chatReleaseKey, feedChatbot, leaveChatbot } from './botRuntime';
import { ChatWidgetView } from './ChatWidget';
import { useChatShell } from './shell';
import { useChatbotVisitor } from './visitor';

// Browser-only switch: false during the server render and the hydration pass, true after.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** The running bot of `config`: React's inputs handed to the store, the widget rendered from it. */
function ChatBotRuntime({ config }: { config: AIChatbotConfig }) {
  const { bot } = config;
  const appName = useAppConfig('name');
  const shell = useChatShell();
  const { language, i18n } = shell.useTranslation();
  const visitor = useChatbotVisitor();
  // Registered before the first render (module load): the same hook for the whole mount.
  const [useHost] = useState(getChatbotHostHook);
  const host = useHost();
  const open = shell.useOpen();
  const levels = chatVisitorAudiences(config.contract?.audiences, visitor.passes);
  const namespace = useChatbotStore((state) => state.shown?.release.namespace);
  const { t } = shell.useTranslation(namespace);
  // In the browser only, once the session is known (a prerendered or cached page never carries
  // the release of its build time; `staleTime: 0` refetches on mount). Read once per set of
  // levels: kept by the store from then on (the query disabled).
  const inBrowser = useSyncExternalStore(subscribeNever, onClient, onServer);
  const kept = useChatbotStore(
    (state) => state.read?.key === chatReleaseKey(bot, language, levels)
  );
  const list = useCrudList(chatbotReleaseEntity, {
    queryOptions: chatReleaseQuery(bot, language, levels),
    clientSort: null,
    enabled: inBrowser && visitor.ready && !kept,
    staleTime: 0,
  });
  // A cached copy being refetched is not an answer yet (it may be a stale empty one).
  const reading = !kept && (!inBrowser || list.loading || list.fetching);
  useEffect(() =>
    feedChatbot({
      config,
      visitor,
      levels,
      language,
      i18n,
      rows: reading ? undefined : list.items,
      readError: list.error ?? null,
      host,
      appName,
      t,
      shell,
      open,
    })
  );
  useEffect(() => leaveChatbot, []);
  const shown = useChatbotStore((state) => state.shown !== null);
  if (!shown) return null;
  return (
    <ChatWidgetView
      {...host.widget}
      cards={host.cards}
      launcher={false}
      avatar={getChatbotLauncher().avatar}
      headless={config.ui === 'headless'}
    />
  );
}

/**
 * The app's bot, from `appConfig.ai.chatbot` (the framework mounts it on every page; an app
 * never renders it itself). Renders nothing without that entry, with `ui: 'none'`, on the
 * server, before the first release is read, and when the bot cannot run (the cause is logged
 * once). The bot is its store's: a remount (the layouts' client tree at a sign-in, React's
 * development double effects) reads nothing again and reopens nothing. On a user change
 * (sign-in, sign-out, the levels they reach, language) the widget stays on the last tree, busy
 * (launcher disabled, typing dots), with the facts it was shown for, until the new visitor's
 * release is read and `userChangeDelayMs` passed; the store then moves the bot to a new engine
 * on it and opens the conversation by the rules of CHATBOT.md section 10 (Conversations).
 * `ui: 'headless'`: the bot runs and renders nothing; the app's UI uses `useChatbot`.
 *
 * @returns The widget, or nothing
 *
 * @example
 * ```ts
 * // src/config/app.ts
 * export const appConfig: AppConfig = { ai: { chatbot: { bot: 'shop', contract: SHOP_BOT_CONTRACT } } };
 * ```
 */
export function ChatBot() {
  const config = useAIConfig()?.chatbot;
  if (!config || config.ui === 'none') return null;
  return <ChatBotRuntime config={config} />;
}
