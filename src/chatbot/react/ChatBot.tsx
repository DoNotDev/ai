'use client';
// packages/features/ai/src/chatbot/react/ChatBot.tsx

/**
 * @fileoverview ChatBot (the published bot, SSOT component)
 * @description The bot of the app, from its config: `appConfig.ai.chatbot` names the bot; the
 * framework mounts the bot on every page (`ChatBotMount`: the launcher in the server HTML, this
 * runtime loaded on intent, `@donotdev/ui` layouts). It reads the
 * visitor's session facts (role, tier, signed in: `@donotdev/auth` when installed), the app's
 * registered host (`registerChatbotHost`), and the visitor's release through the CRUD layer
 * (their role's and tier's cut of the latest version, their language: one row, read in the
 * browser once the session is known, never during the server render, so a prerendered or
 * cached page never carries a stale release; row-level security serves only their rows); checks the host against the
 * release's contract; renders the widget (or only runs the engine: `ui: 'headless'`). Turns are
 * saved in batches through CRUD creates (unconfirmed ones wait in `sessionStorage` for the next
 * page; each visitor bubble shows its tick once its turn is saved); typed text goes to the app's
 * route function when the release lets the visitor type. The contract's hand-over actions
 * (`handoff`) post the end rating before they run; the first one is the reply button a jump to a
 * missing step offers (`contactAction`, titled with the framework's generic "Contact us": the
 * contract's labels are the editor's).
 *
 * Failure is graceful: off (no config) or `ui: 'none'`, nothing renders; on but failing (no
 * release, a failed read, a host that does not implement the contract), nothing renders, the
 * page is unaffected, the real cause is logged once (`handleError`) and the bot's status is
 * `error` (`useChatbot('status')`).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import {
  CHATBOT_SESSION_FACTS,
  DoNotDevError,
  ERROR_CODES,
  handleError,
  useAIConfig,
} from '@donotdev/core';
import type {
  AIChatbotConfig,
  ChatRelease,
  ChatText,
  ChatTurnContext,
  ChatTurnRecord,
  ChatTurnRow,
} from '@donotdev/core';
import { useCrudList } from '@donotdev/crud';

import { chatbotReleaseEntity } from '../../entities';
import { chatTreeDocumentFromRelease } from '../audience';
import { findChatHostMismatches } from '../contract';
import { getChatbotHostHook, getChatbotLauncher } from '../host';
import type { ChatbotHost } from '../host';
import { callChatRoute, createChatRouter } from '../route';
import { appendChatTurns, chatReleaseQuery } from '../storage';
import { parseChatRelease } from '../stored';
import { createChatTurnQueue } from '../turnQueue';
import type { ChatTurnQueue, ChatTurnStash } from '../turnQueue';
import { setChatbotRuntime } from '../useChatbot';
import { ChatWidget } from './ChatWidget';
import { translateChatText } from './helpers';
import { useChatShell } from './shell';
import { useChatTreeTenant } from './useChatTreeTenant';
import { useChatbotVisitor } from './visitor';

/** `sessionStorage` key prefix (+ bot id) of the turns a page could not confirm saved. */
export const CHAT_TURN_STASH_PREFIX = 'dndev-chatbot-turns:';

// Browser-only switch: false during the server render and the hydration pass, true after.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

/**
 * Title of the hand-over reply button a jump to a missing step offers: the framework's (a
 * contract action's `label` is the editor's, in a namespace a visitor's page may not load).
 */
const RECOVERY_CONTACT_LABEL: ChatText = { key: 'ai:chatbot.recovery.contact' };

/** Session facts: a change restarts a started conversation (new role, tier or sign-in). */
const SESSION_RESTART_FACTS: readonly string[] = Object.values(
  CHATBOT_SESSION_FACTS
);

/** Unconfirmed turns of a bot wait in this tab's `sessionStorage` until the next page sends them. */
function sessionTurnStash(bot: string): ChatTurnStash {
  const key = `${CHAT_TURN_STASH_PREFIX}${bot}`;
  return {
    save: (rows) => {
      if (rows.length === 0) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, JSON.stringify(rows));
    },
    take: () => {
      const raw = window.sessionStorage.getItem(key);
      window.sessionStorage.removeItem(key);
      if (raw === null) return [];
      try {
        return JSON.parse(raw) as ChatTurnRow[];
      } catch (error) {
        handleError(error, {
          userMessage: 'Chatbot: stashed turns unreadable, dropped',
        });
        return [];
      }
    },
  };
}

/**
 * Logs a bot failure once through the framework's error path, in the bot's words, with the real
 * cause: the failure's code (a CRUD error's, e.g. `permission-denied`, `rate-limit-exceeded`)
 * and the backend's message (`details.originalMessage`, else the error's message). Never a toast.
 *
 * @param message - What failed (`Chatbot "shop": saving the conversation failed`)
 * @param failure - The error
 * @param context - Extra fields for the error report
 */
export function logChatbotFailure(
  message: string,
  failure: unknown,
  context: Record<string, unknown>
): void {
  const code =
    failure instanceof DoNotDevError ? failure.code : ERROR_CODES.UNKNOWN;
  const original =
    failure instanceof DoNotDevError ? failure.details?.originalMessage : undefined;
  const cause =
    typeof original === 'string'
      ? original
      : failure instanceof Error
        ? failure.message
        : String(failure);
  handleError(
    new DoNotDevError(message, code, {
      source: 'api',
      details: { originalMessage: cause, ...context },
    }),
    { context, showNotification: false }
  );
}

/** The names a host implements, by contract part (session facts are the bot's own). */
const implementationOf = (host: ChatbotHost) => ({
  facts: Object.keys(host.facts ?? {}),
  params: Object.keys(host.params ?? {}),
  actions: Object.keys(host.actions ?? {}),
  lookups: Object.keys(host.lookups ?? {}),
  cards: Object.keys(host.cards ?? {}),
});

/** The release row read, parsed (a malformed row is a problem, never skipped). */
function releaseOf(
  row: unknown,
  readError: Error | null
): { release: ChatRelease | null; error: Error | null } {
  if (readError) return { release: null, error: readError };
  if (row === undefined) return { release: null, error: null };
  try {
    return { release: parseChatRelease(row), error: null };
  } catch (parseError) {
    return {
      release: null,
      error:
        parseError instanceof Error ? parseError : new Error(String(parseError)),
    };
  }
}

/** Why the bot is not shown, or null (shown, or still loading). */
function problemOf(
  release: ChatRelease | null,
  error: Error | null,
  loading: boolean,
  host: ChatbotHost,
  bot: string,
  where: string
): Error | null {
  if (error) return error;
  if (loading) return null;
  if (!release) {
    return new Error(
      `Chatbot "${bot}": no published release for this visitor (${where}). Publish the bot from the editor.`
    );
  }
  const missing = findChatHostMismatches(
    release.contract,
    implementationOf(host)
  );
  return missing.length > 0
    ? new Error(
        `Chatbot "${bot}" v${release.version}: the registered host (registerChatbotHost) does not implement the published contract: ${missing.join(', ')}`
      )
    : null;
}

/** Latest values the engine's callbacks read (they are created once). */
interface Latest {
  translate: (text: ChatText) => string;
  language: string;
  role: string;
  tier: string;
}

/** The running bot of `config` (mounted only when the config asks for a visitor bot). */
function ChatBotRuntime({ config }: { config: AIChatbotConfig }) {
  const { bot } = config;
  const shell = useChatShell();
  const { language } = shell.useTranslation();
  const visitor = useChatbotVisitor();
  // Registered before the first render (module load): the same hook for the whole mount.
  const [useHost] = useState(getChatbotHostHook);
  const host = useHost();

  const audience = { role: visitor.role, tier: visitor.tier };
  // In the browser only (not during the server render nor the hydration pass), once the session
  // is known: a prerendered or cached page must never carry the release of its build time, and
  // `staleTime: 0` refetches on mount whatever a page's cache holds. The bot renders nothing on
  // the server anyway.
  const inBrowser = useSyncExternalStore(subscribeNever, onClient, onServer);
  // Only the current audience's release is ever read: once read, the bot keeps the row and its
  // query is disabled (a session change resets the cache, which would refetch the old audience's
  // query before the new one takes over: a wasted read and a stale flash). The kept row is the
  // answer, never the disabled query's data: the CRUD key also follows the session scope, so a
  // disabled query can come back empty and not loading (read as "no release", the bot hidden).
  // A new audience (role, tier, language) is a new key, read once.
  const audienceKey = [bot, language, audience.role, audience.tier].join('\n');
  const [settled, setSettled] = useState<{ key: string; row: unknown } | null>(null);
  const kept = settled?.key === audienceKey ? settled : null;
  const list = useCrudList(chatbotReleaseEntity, {
    queryOptions: chatReleaseQuery(bot, language, audience),
    clientSort: null,
    enabled: inBrowser && visitor.ready && kept === null,
    staleTime: 0,
  });
  // A cached copy being refetched is not an answer yet (it may be a stale empty one).
  const reading = kept === null && (!inBrowser || list.loading || list.fetching);
  const fetched = reading ? undefined : list.items[0];
  const read = kept
    ? releaseOf(kept.row, null)
    : releaseOf(fetched, list.error ?? null);
  const readDone =
    kept === null &&
    inBrowser &&
    visitor.ready &&
    !reading &&
    !list.error &&
    fetched !== undefined;
  useEffect(() => {
    if (readDone) setSettled({ key: audienceKey, row: fetched });
    // `fetched` is the row of this read: set once, when the read is done.
  }, [readDone, audienceKey]);
  const release = read.release;
  const document = release ? chatTreeDocumentFromRelease(release) : null;
  const tenant = useChatTreeTenant(document);
  const { t } = shell.useTranslation(release?.namespace);

  const problem = visitor.ready
    ? problemOf(
        release,
        read.error,
        reading,
        host,
        bot,
        `${audience.role}/${audience.tier}, ${language}`
      )
    : null;
  const problemMessage = problem?.message ?? null;
  const reported = useRef<string | null>(null);

  // Runtime state: loading while mounted, failed on a problem, none once unmounted (an attached
  // engine makes the bot ready).
  useEffect(() => {
    setChatbotRuntime('loading');
    return () => setChatbotRuntime('none');
  }, []);
  useEffect(() => {
    if (!problem) {
      setChatbotRuntime('loading');
      return;
    }
    setChatbotRuntime('failed');
    if (reported.current === problem.message) return;
    reported.current = problem.message;
    // The real cause (an adapter's `details.originalMessage` included) is in the log.
    handleError(problem, {
      userMessage: `Chatbot "${bot}" is not shown`,
      context: { bot, role: audience.role, tier: audience.tier, language },
    });
    // Reported once per distinct reason.
  }, [problemMessage]);

  const latest = useRef<Latest>({
    translate: () => '',
    language,
    role: audience.role,
    tier: audience.tier,
  });
  latest.current = {
    translate: (text) =>
      translateChatText((key, options) => t(key, options), text, host.params),
    language,
    role: audience.role,
    tier: audience.tier,
  };

  const [queue, setQueue] = useState<ChatTurnQueue | null>(null);
  useEffect(() => {
    const created = createChatTurnQueue({
      sink: { append: appendChatTurns },
      onError: (failure, batch, willRetry) =>
        logChatbotFailure(`Chatbot "${bot}": saving the conversation failed`, failure, {
          conversationId: batch[0]?.conversationId,
          turns: batch.length,
          willRetry,
        }),
      stash: sessionTurnStash(bot),
    });
    setQueue(created);
    const flush = () => void created.flush();
    // The navigation may cancel the last send: what is not confirmed waits for the next page.
    const onPageHide = () => {
      created.stashPending();
      flush();
    };
    const onVisibility = () => {
      if (window.document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', onPageHide);
    window.document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.document.removeEventListener('visibilitychange', onVisibility);
      onPageHide();
    };
  }, [bot]);

  const [router] = useState(() =>
    createChatRouter(callChatRoute, () => latest.current.translate)
  );

  const ready =
    !problem && visitor.ready && host.ready && release && tenant && queue;
  // The last tree shown, with the session it was shown for: while a new visitor's tree loads the
  // widget stays mounted on it, busy, instead of vanishing (a launcher that disappears and comes
  // back shifts under the visitor's finger). Only the first load renders nothing.
  const shown = useRef<{
    release: ChatRelease;
    tenant: NonNullable<typeof tenant>;
    session: { role: string; tier: string; signedIn: boolean };
  } | null>(null);
  if (ready) {
    shown.current = {
      release,
      tenant,
      session: { role: visitor.role, tier: visitor.tier, signedIn: visitor.signedIn },
    };
  } else if (problem) {
    shown.current = null;
  }
  const current = shown.current;
  if (!queue || !current) return null;
  const busy = !ready;

  const onTurn = (turn: ChatTurnRecord, context: ChatTurnContext) =>
    queue.push({
      ...turn,
      ...context,
      role: latest.current.role,
      tier: latest.current.tier,
      page: window.location.pathname,
      language: latest.current.language,
    });

  const widget = host.widget ?? {};
  const handoffs = current.release.contract.actions.filter((action) => action.handoff === true);
  return (
    <ChatWidget
      key={`${current.release.version}\n${current.release.role}\n${current.release.tier}\n${current.release.language}`}
      busy={busy}
      {...widget}
      launcher={false}
      avatar={getChatbotLauncher().avatar}
      restartOnFacts={[...SESSION_RESTART_FACTS, ...(widget.restartOnFacts ?? [])]}
      headless={config.ui === 'headless'}
      tenant={current.tenant}
      facts={{
        ...host.facts,
        [CHATBOT_SESSION_FACTS.ROLE]: current.session.role,
        [CHATBOT_SESSION_FACTS.TIER]: current.session.tier,
        [CHATBOT_SESSION_FACTS.SIGNED_IN]: current.session.signedIn,
      }}
      params={host.params}
      actions={host.actions}
      resolvers={host.lookups}
      cards={host.cards}
      handoffActions={handoffs.map((action) => action.name)}
      contactAction={
        handoffs[0]
          ? { action: handoffs[0].name, label: RECOVERY_CONTACT_LABEL }
          : undefined
      }
      router={current.release.tree.freeText ? router : undefined}
      onTurn={onTurn}
    />
  );
}

/**
 * The app's bot, from `appConfig.ai.chatbot` (the framework mounts it on every page; an app
 * never renders it itself). Renders nothing without that entry, with `ui: 'none'`, on the
 * server, before the first release is read, and when the bot cannot run (the cause is
 * logged once). When the visitor changes (role, tier, language) the widget stays mounted, busy
 * (launcher disabled, typing dots), until the new visitor's release is read, then restarts on it;
 * only the current audience's release is read. `ui: 'headless'`: the bot runs and renders nothing; the app's UI uses
 * `useChatbot`. Restarts on a new published version, role, tier or language.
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
