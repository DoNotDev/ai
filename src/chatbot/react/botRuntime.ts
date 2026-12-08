'use client';
// packages/features/ai/src/chatbot/react/botRuntime.ts

/**
 * @fileoverview The bot's runtime: everything the bot does, in its store
 * @description Store actions on `useChatbotStore`; components hand React's inputs to the store
 * once per render ({@link feedChatWidget}: a widget's props, a code-defined tenant;
 * {@link feedChatbot}: the published bot's config, session, host and release rows read through
 * CRUD) and render from the store. Both run the engine one way ({@link runEngine}): created once
 * per identity and opened once from its conversation source, never per mount; the latest options
 * and facts applied; started on the panel's first open. The published bot adds the visitor's
 * transitions (busy for `userChangeDelayMs` on every user change: a sign-in, a sign-out, an
 * audience or status change, then the conversation continues with the tree's welcome; a sign-in saves the queued turns, claims the guest
 * conversation and clears its copy; a sign-out clears it), the release kept per set of levels,
 * the tree shown, one conversation source (the browser's copy for a guest, the server for a
 * signed-in visitor), the turn queue, the persisted part and the other tabs. Rules: CHATBOT.md
 * section 10 (Conversations).
 *
 * @version 0.1.0
 * @since 0.3.16
 * @author AMBROISE PARK Consulting
 */

import {
  CHATBOT_SESSION_FACTS,
  DoNotDevError,
  ERROR_CODES,
  handleError,
  pickChatRelease,
  translateChatText,
} from '@donotdev/core';
import type {
  AIChatbotConfig,
  ChatAudience,
  ChatFacts,
  ChatRelease,
  ChatText,
  ChatTree,
  ChatTurnRecord,
  ChatTurnRow,
} from '@donotdev/core';

import { chatTreeDocumentFromRelease } from '../audience';
import { callChatClaim } from '../claim';
import { chatLiveParams, findChatHostMismatches } from '../contract';
import { chatTenantFromDocument, registerChatTreeMessages } from '../document';
import type { ChatI18nBundleTarget } from '../document';
import { createChatEngine } from '../engine';
import { chatConversationFromTurns, chatMessagesFromTurns, renderChatOutputs } from '../history';
import { getChatbotLauncher } from '../host';
import type { ChatbotHost } from '../host';
import { callChatFaq, createChatFaq } from '../faq';
import { callChatGenerate, createChatGenerator } from '../generate';
import { callChatPropose, createChatProposer } from '../propose';
import { callChatRoute, createChatRouter } from '../route';
import { appendChatTurns, readChatConversation, readChatConversations } from '../storage';
import { parseChatRelease } from '../stored';
import { createChatTurnQueue, isChatTurnConflict } from '../turnQueue';
import { chatTreeTakesText } from '../validateTree';
import type {
  ChatActionHandler,
  ChatConversationState,
  ChatEngine,
  ChatEngineConfig,
  ChatEngineSnapshot,
} from '../types';
import {
  CHAT_GUEST_IDLE_MS,
  chatbotPersistApi,
  setBotEntry,
  setChatbot,
  useChatbotStore,
} from '../useChatbot';
import type { ChatbotEngineOptions, ChatbotShown, ChatbotStoreState } from '../useChatbot';
import { COMPACT_QUERY, sameFacts } from './helpers';
import type { ChatTextParams } from './helpers';
import type { ChatShell } from './shell';
import type { ChatWidgetProps } from './types';
import type { ChatbotVisitor } from './visitor';

/**
 * The conversation an engine continues ({@link ChatConversationSource.open}): a snapshot (the
 * guest's copy, `engine.restore`) or a conversation rebuilt from stored turns (`engine.resume`;
 * `welcome`: the visitor's welcome step runs below it).
 */
export type ChatResume =
  { snapshot: ChatEngineSnapshot } | { conversation: ChatConversationState; welcome?: boolean };

/**
 * Where a bot's conversation comes from and is kept (the published bot: the server for a
 * signed-in visitor, the browser for a guest, CHATBOT.md section 10). Read when the store creates
 * the engine, never per mount.
 */
export interface ChatConversationSource {
  /**
   * Runs once per engine: the conversation to continue, or null (a new one starts). Meanwhile
   * the conversation does not start. A rejection is logged and a new conversation starts.
   */
  open(): Promise<ChatResume | null>;
  /**
   * Receives every settled state (`engine.snapshot()`), and null right after a restart (« New
   * conversation ») or a conversation `open` could not restore: the copy left is dropped before
   * the new one settles. Must not throw (a failure is logged).
   */
  keep?(snapshot: ChatEngineSnapshot | null): void;
}

/** The engine side of a widget's props: the engine config without `channel` (always `'web'`). */
export interface ChatbotEngineConfig extends Omit<ChatEngineConfig, 'channel'> {
  /**
   * Where the conversation comes from ({@link ChatConversationSource}): read once, when the
   * store creates the engine. Absent: each new engine starts a new conversation.
   */
  conversation?: ChatConversationSource;
  /**
   * Live values of tenant texts by placeholder name (`{ minimum: '€30', carriers: ['DHL', 'UPS'] }`):
   * values the tree cannot hold (formatted amounts, translated lists). Every tenant text is
   * translated with `{ ...params, ...text.params }` (the tree's own params win). Changing it
   * updates the texts and never restarts the conversation. The engine does not see it.
   */
  params?: ChatTextParams;
  /**
   * Runs when the visitor starts a new conversation (the header's « New conversation »),
   * awaited before the engine restarts: the published bot saves its queued turns first. A
   * rejection stops the restart (reported like an engine error, `onError`).
   */
  onNewConversation?: () => Promise<void>;
}

/** The store's state now. */
const get = (): ChatbotStoreState => useChatbotStore.getState();

// =============================================================================
// Failures
// =============================================================================

/**
 * Logs a bot failure once through the framework's error path, in the bot's words, with the real
 * cause: the failure's code (a CRUD error's, e.g. `permission-denied`) and the backend's message
 * (`details.originalMessage`, else the error's message). Never a toast.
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
  const code = failure instanceof DoNotDevError ? failure.code : ERROR_CODES.UNKNOWN;
  const original = failure instanceof DoNotDevError ? failure.details?.originalMessage : undefined;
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

/**
 * Reports a widget failure (an engine call, speech, an upload): logged (`console.error`) and
 * handed to the widget's `onError`, never swallowed.
 *
 * @param error - The failure
 */
export function reportChatbotError(error: unknown): void {
  const failure = error instanceof Error ? error : new Error(String(error));
  console.error('[ChatBot]', failure);
  get().options?.onError?.(failure);
}

/**
 * Runs an engine call, reporting a failure ({@link reportChatbotError}).
 *
 * @param call - The call
 * @returns Whether it succeeded
 */
export function runChatbotCall(call: () => Promise<void>): Promise<boolean> {
  return call().then(
    () => true,
    (error: unknown) => {
      reportChatbotError(error);
      return false;
    }
  );
}

// =============================================================================
// The engine (every widget)
// =============================================================================

/** The tree's JSON by tree object (a code-defined tenant's engine follows its tree). */
const treeJson = new WeakMap<ChatTree, string>();

/** The engine identity of a code-defined tenant: its id and tree (by value). */
function tenantKeyOf(tenant: ChatWidgetProps['tenant']): string {
  let json = treeJson.get(tenant.tree);
  if (json === undefined) {
    json = JSON.stringify(tenant.tree);
    treeJson.set(tenant.tree, json);
  }
  return `${tenant.id}\n${json}`;
}

/** Runs a source's `keep`, logging a failure. */
function keepSafely(source: ChatConversationSource, snapshot: ChatEngineSnapshot | null): void {
  try {
    source.keep?.(snapshot);
  } catch (error) {
    console.error('[ChatBot] conversation not kept', error);
  }
}

/** Starts the conversation when the panel is open, the engine idle and nothing is opening (headless: the app starts it). */
function startIfOpen(): void {
  const { engine, opening, open, options } = get();
  if (!engine || opening || !open || options?.headless || engine.getState().status !== 'idle')
    return;
  void runChatbotCall(() => engine.start());
}

/**
 * Creates the engine of `key` (channel `'web'`), replacing the previous one: its state mirrored,
 * its conversation opened once from `options.conversation` (restored or resumed; `opening` until
 * it settled; a failure is logged and a new conversation starts) and every settled state kept
 * through it. Its callbacks read the latest options while it is the store's engine.
 */
function createEngine(key: string, options: ChatbotEngineOptions): void {
  const { stopEngine } = get();
  const {
    conversation: _conversation,
    params: _params,
    onNewConversation: _onNewConversation,
    translate: _translate,
    ...config
  } = options;
  // The engine being created (its getters may be read while it is built).
  let engine: ChatEngine | null = null;
  const current = () => engine !== null && get().engine === engine;
  const latest = (): ChatbotEngineOptions => (current() ? get().options : null) ?? options;
  const created = createChatEngine({
    ...config,
    channel: 'web',
    get resolvers() {
      return latest().resolvers;
    },
    get actions() {
      return latest().actions;
    },
    get router() {
      return latest().router;
    },
    get propose() {
      return latest().propose;
    },
    get generate() {
      return latest().generate;
    },
    get faq() {
      return latest().faq;
    },
    get onTurn() {
      const { onTurn } = latest();
      return (
        onTurn &&
        // Stored verbatim: each displayed text as the visitor sees it now.
        ((turn: ChatTurnRecord) =>
          onTurn(
            { ...turn, outputs: renderChatOutputs(turn.outputs ?? [], latest().translate) },
            {
              entry: get().entry ?? 'link',
              device: window.matchMedia(COMPACT_QUERY).matches ? 'phone' : 'desktop',
            }
          ))
      );
    },
  });
  engine = created;
  const source = options.conversation ?? null;
  /** Conversation of the copy the source keeps, null when none. */
  let kept: string | null = null;
  const unsubscribe = created.subscribe(() => {
    if (!current()) return;
    setChatbot({ conversation: created.getState() });
    if (!source) return;
    const snapshot = created.snapshot();
    if (!snapshot) {
      // A restart (« New conversation »): the copy kept is no longer the visitor's conversation.
      if (kept !== null && created.getState().conversationId !== kept) {
        kept = null;
        keepSafely(source, null);
      }
      return;
    }
    kept = snapshot.conversationId;
    keepSafely(source, snapshot);
  });
  const history = options.history;
  setChatbot({
    engine: created,
    engineKey: key,
    tenant: options.tenant,
    conversation: created.getState(),
    opening: source !== null,
    facts: options.facts,
    options,
    stopEngine: unsubscribe,
    translate: (text) => latest().translate(text),
    history: history
      ? {
          list: () => (latest().history ?? history).list(),
          read: (id) => (latest().history ?? history).read(id),
        }
      : null,
  });
  stopEngine?.();
  if (!source) return;
  void source
    .open()
    .then(async (found) => {
      // Replaced meanwhile, or started (an app's headless UI): the open is moot.
      if (found === null || !current() || created.getState().status !== 'idle') return;
      if ('snapshot' in found) {
        created.restore(found.snapshot);
        return;
      }
      await created.resume(found.conversation, found.welcome ? { welcome: true } : undefined);
    })
    .catch((error: unknown) => {
      // Not restorable (another tree or format) or not readable: a new conversation starts.
      console.error('[ChatBot] conversation not opened, a new one starts', error);
      if (current() && created.getState().status === 'idle') keepSafely(source, null);
    })
    .finally(() => {
      if (!current()) return;
      setChatbot({ opening: false });
      startIfOpen();
    });
}

/**
 * Runs the engine of `key` with the latest options: created once per key (another key replaces
 * it), its options and facts set (a watched fact's change restarts a started conversation), the
 * panel's open state recorded (unread counts from the last close) and the conversation started
 * on the first open.
 *
 * @param key - The engine's identity
 * @param options - The widget's options
 * @param open - The panel is open
 */
export function runEngine(key: string, options: ChatbotEngineOptions, open: boolean): void {
  if (get().engineKey !== key) createEngine(key, options);
  const { engine, facts, conversation } = get();
  const patch: Partial<ChatbotStoreState> = { options };
  if (open !== get().open) {
    patch.open = open;
    // Closing before the conversation started counts nothing as unread.
    if (open) patch.closedAt = null;
    else if (conversation && conversation.status !== 'idle')
      patch.closedAt = new Date().toISOString();
  }
  const changed = !sameFacts(facts, options.facts);
  if (changed) patch.facts = options.facts;
  setChatbot(patch);
  if (engine && changed) engine.setFacts(options.facts);
  startIfOpen();
}

/** The app's action handlers, each closing the panel first (an action hands the visitor over to the app). */
function closingActions(
  actions: Readonly<Record<string, ChatActionHandler>> | undefined,
  shell: ChatShell
): Readonly<Record<string, ChatActionHandler>> | undefined {
  if (!actions) return undefined;
  return Object.fromEntries(
    Object.entries(actions).map(([id, handler]): [string, ChatActionHandler] => [
      id,
      (payload, ctx) => {
        shell.setOpen(false);
        return handler(payload, ctx);
      },
    ])
  );
}

/** The React inputs of a widget the store needs: the translation, the shell and its open state. */
export interface ChatWidgetInput {
  t: (key: string, options?: Record<string, unknown>) => string;
  shell: ChatShell;
  open: boolean;
}

/**
 * A code-defined tenant's widget hands its props to the store (once per render): its engine runs
 * by {@link runEngine}, identified by the tenant's id and tree.
 *
 * @param props - The widget's props
 * @param input - Translation, shell and open state
 */
export function feedChatWidget(props: ChatWidgetProps, input: ChatWidgetInput): void {
  const busy = props.busy ?? false;
  if (get().busy !== busy) setChatbot({ busy });
  runEngine(
    tenantKeyOf(props.tenant),
    {
      ...props,
      actions: closingActions(props.actions, input.shell),
      translate: (text: ChatText) => translateChatText(input.t, text, props.params),
    },
    input.open
  );
}

/** A widget leaves the page: nothing is busy any more, no runtime is mounted (the engine stays). */
export function leaveChatbot(): void {
  lastInput = null;
  setChatbot({ runtime: 'none', busy: false });
}

// =============================================================================
// The published bot
// =============================================================================

/** Saves a batch with the shown visitor's id; a signed-in visitor's saved turn is noticed by the other tabs. */
async function saveTurns(bot: string, batch: readonly ChatTurnRow[]): Promise<void> {
  const userId = get().shown?.userId ?? null;
  await appendChatTurns(batch, userId);
  const last = batch.at(-1);
  if (userId === null || last === undefined) return;
  setBotEntry('notice', bot, {
    userId,
    conversationId: last.conversationId,
    seq: last.seq,
  });
}

/** One key per turn (conversation, seq): a turn stashed twice is kept once. */
const turnKey = (row: ChatTurnRow): string => `${row.conversationId}\n${row.seq}`;

/** The published bot's latest inputs: a change of the store's own (a reload, the end of a user change) runs them again. */
let lastInput: ChatbotInput | null = null;

/** Runs the published bot again with its latest inputs, after a change of the store's own. */
const refeed = (patch: Partial<ChatbotStoreState>): void => {
  setChatbot(patch);
  if (lastInput) feedChatbot(lastInput);
};

/** Opens the conversation again (a new engine): a conflict, another tab's turn. */
const reload = (): void => refeed({ reloads: get().reloads + 1 });

/**
 * Another tab wrote the persisted part: a guest's conversation another tab moved, or a
 * signed-in visitor's turn another tab saved, opens the conversation again here (one this tab is
 * running or ahead on is left alone).
 */
function followOtherTabs(): void {
  const { engine, opening, shown, guest, notice, options } = get();
  if (!engine || !shown || !options || opening) return;
  if (engine.getState().status === 'running') return;
  const bot = options.tenant.id;
  const snapshot = engine.snapshot();
  const other =
    shown.userId === null
      ? guest[bot]?.snapshot
      : notice[bot]?.userId === shown.userId
        ? notice[bot]
        : undefined;
  if (!other) return;
  if (
    snapshot === null ||
    other.conversationId !== snapshot.conversationId ||
    other.seq > snapshot.seq
  )
    reload();
}

/**
 * Starts the published bot once per page: reads the persisted part (`localStorage`, after mount
 * only), creates the turn queue (the turns another page could not confirm are sent; its stash is
 * the store's, shared by the tabs) and registers the page listeners for the app's lifetime
 * (`pagehide`: stash and send; hidden tab: send; the other tabs' writes).
 */
function startOnce(config: AIChatbotConfig): void {
  if (get().queue) return;
  const { bot } = config;
  const persist = chatbotPersistApi();
  // `localStorage` is synchronous: the persisted part is read when this returns.
  if (!persist.hasHydrated()) void persist.rehydrate();
  const queue = createChatTurnQueue({
    sink: { append: (batch) => saveTurns(bot, batch) },
    onError: (failure, batch, willRetry) => {
      logChatbotFailure(`Chatbot "${bot}": saving the conversation failed`, failure, {
        conversationId: batch[0]?.conversationId,
        turns: batch.length,
        willRetry,
      });
      // Another device went on with this conversation: continue after its turns.
      if (isChatTurnConflict(failure)) reload();
    },
    stash: {
      save: (rows) => {
        if (rows.length === 0) return;
        const merged = new Map((get().stash[bot] ?? []).map((row) => [turnKey(row), row]));
        for (const row of rows) merged.set(turnKey(row), row);
        setBotEntry('stash', bot, [...merged.values()]);
      },
      take: () => {
        const rows = get().stash[bot] ?? [];
        setBotEntry('stash', bot, undefined);
        return [...rows];
      },
    },
  });
  setChatbot({ queue, userChangeDelayMs: config.userChangeDelayMs ?? 0 });
  if (listening) return;
  // Once for the app's lifetime (never tied to a mount); each reads the store's queue then.
  listening = true;
  // The navigation may cancel the last send: what is not confirmed waits for the next page.
  window.addEventListener('pagehide', () => {
    get().queue?.stashPending();
    void get().queue?.flush();
  });
  window.document.addEventListener('visibilitychange', () => {
    if (window.document.visibilityState === 'hidden') void get().queue?.flush();
  });
  persist.onFinishHydration(followOtherTabs);
}

/** The page listeners are registered (once per app). */
let listening = false;

/**
 * A sign-in's transition, in order: the queued turns saved (as the guest), the guest
 * conversation claimed (`chatbot-claim`), its copy cleared in every tab whatever the outcome. A
 * refused or failed claim is logged once. No copy: nothing to claim.
 */
async function claimGuestConversation(bot: string): Promise<void> {
  await get().queue?.flush();
  const copy = get().guest[bot];
  if (!copy) return;
  const { conversationId } = copy.snapshot;
  try {
    const { claimed } = await callChatClaim(conversationId);
    if (!claimed) throw new Error(`conversation ${conversationId} belongs to another account`);
  } catch (failure) {
    logChatbotFailure(`Chatbot "${bot}": the guest conversation was not kept at sign-in`, failure, {
      bot,
    });
  } finally {
    // The guest copy never outlives the sign-in, in any tab.
    setBotEntry('guest', bot, undefined);
  }
}

/** The pending end of the busy state after a user change (a newer change restarts it). */
let userChangeTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The visitor the bot sees (once the session and the host's facts are known; the same visitor
 * and access again do nothing). `access`: their audiences and status (`userStatusOf`). On every
 * user change (sign-in, sign-out, an audience or status change) the bot is busy for
 * `userChangeDelayMs`. A sign-in also claims the guest conversation; a sign-out clears the guest
 * copy and the notice and opens a new guest conversation (the guest starts empty).
 */
function seeVisitor(bot: string, userId: string | null, access: string): void {
  const { visitor: previous, userChangeDelayMs, claim } = get();
  if (previous === userId && get().access === access) return;
  const signOut = userId === null && previous !== undefined && previous !== null;
  // The first visitor of the page is not a change.
  const userChange = previous !== undefined && userChangeDelayMs > 0;
  setChatbot({
    visitor: userId,
    access,
    claim: userId === null ? null : previous === userId ? claim : claimGuestConversation(bot),
    userChange,
    reloads: get().reloads + (signOut ? 1 : 0),
  });
  if (signOut) {
    // The account's conversation never carries over to the guest.
    setBotEntry('guest', bot, undefined);
    setBotEntry('notice', bot, undefined);
  }
  clearTimeout(userChangeTimer);
  if (userChange)
    userChangeTimer = setTimeout(() => refeed({ userChange: false }), userChangeDelayMs);
}

/** What the published bot's conversation is opened with (the tree shown). */
interface ConversationOptions {
  bot: string;
  userId: string | null;
  /** Audience of the release shown. */
  audience: ChatAudience;
  tree: ChatTree;
  /** The visitor's audience or status changed since the tree shown before (in this page). */
  userChanged: boolean;
}

/**
 * The published bot's conversation (CHATBOT.md section 10, Conversations). A guest's: the
 * browser's copy (every tab), restored unless 30 minutes passed since its last turn (cleared);
 * every settled state kept while the visitor is a guest. A signed-in visitor's: the server is the
 * only copy; the sign-in's claim and the queued turns awaited, the latest conversation continues,
 * with this tree's welcome below it when it was served to another user: its last turn to another
 * audience, or the tree shown before to another audience or status in this page (a sign-in, a
 * pro approval, an application sent).
 */
function chatConversation(options: ConversationOptions): ChatConversationSource {
  const { bot, userId, audience, tree, userChanged } = options;
  if (userId === null) {
    return {
      open: async () => {
        const copy = get().guest[bot];
        if (!copy) return null;
        if (Date.now() - Date.parse(copy.at) > CHAT_GUEST_IDLE_MS) {
          setBotEntry('guest', bot, undefined);
          return null;
        }
        return { snapshot: copy.snapshot };
      },
      keep: (snapshot) => {
        if (get().visitor !== null) return;
        const previous = get().guest[bot];
        // The time of the last turn: a restore, or another tab's copy, does not move it.
        const same =
          previous !== undefined &&
          snapshot !== null &&
          previous.snapshot.conversationId === snapshot.conversationId &&
          previous.snapshot.seq === snapshot.seq;
        setBotEntry(
          'guest',
          bot,
          snapshot === null
            ? undefined
            : { snapshot, at: same ? previous.at : new Date().toISOString() }
        );
      },
    };
  }
  return {
    open: async () => {
      await get().claim;
      await get().queue?.flush();
      const [latest] = await readChatConversations(bot, userId);
      if (!latest) return null;
      const turns = await readChatConversation(bot, userId, latest.conversationId);
      if (turns.length === 0) return null;
      const conversation = chatConversationFromTurns(turns, tree);
      // Served to another user (a sign-in, an audience change: a pro approval; a status change):
      // it continues, this tree's welcome below it (owner 2026-12-08).
      return userChanged || (latest.audience !== null && latest.audience !== audience)
        ? { conversation, welcome: true }
        : { conversation };
    },
  };
}

/**
 * The visitor's release among the rows read, parsed (a malformed row is a problem, never
 * skipped): the highest level of the latest version (`pickChatRelease`).
 */
function chatReleaseOf(
  rows: readonly unknown[] | undefined,
  readError: Error | null
): { release: ChatRelease | null; error: Error | null } {
  if (readError) return { release: null, error: readError };
  if (rows === undefined) return { release: null, error: null };
  try {
    return {
      release: pickChatRelease(rows.map(parseChatRelease)),
      error: null,
    };
  } catch (parseError) {
    return {
      release: null,
      error: parseError instanceof Error ? parseError : new Error(String(parseError)),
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
  const missing = findChatHostMismatches(release.contract, {
    facts: Object.keys(host.facts ?? {}),
    actions: Object.keys(host.actions ?? {}),
    lookups: Object.keys(host.lookups ?? {}),
    cards: Object.keys(host.cards ?? {}),
  });
  return missing.length > 0
    ? new Error(
        `Chatbot "${bot}" v${release.version}: the registered host (registerChatbotHost) does not implement the published contract: ${missing.join(', ')}`
      )
    : null;
}

/** True when two shown trees are the same (release, tenant, visitor, facts by value). */
const sameShown = (a: ChatbotShown | null, b: ChatbotShown | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.release === b.release &&
    a.tenant === b.tenant &&
    a.userId === b.userId &&
    sameFacts(a.facts, b.facts));

/**
 * The release read key: bot, language and the levels read. New levels or a new language are a
 * new read, kept once read (its query disabled from then on).
 *
 * @param bot - The bot
 * @param language - The visitor's language
 * @param levels - The audiences the visitor reaches
 * @returns The key
 */
export function chatReleaseKey(
  bot: string,
  language: string,
  levels: readonly ChatAudience[]
): string {
  return [bot, language, ...levels].join('\n');
}

/**
 * The visitor's status (the contract's facts marked `userStatus`) as one comparable value: a
 * change of it is a user change.
 */
const userStatusOf = (config: AIChatbotConfig, facts: ChatFacts | undefined): string =>
  JSON.stringify(
    (config.contract?.facts ?? [])
      .filter((fact) => fact.userStatus === true)
      .map((fact) => facts?.[fact.name] ?? null)
  );

/** The React inputs of the published bot, handed to the store once per render. */
export interface ChatbotInput extends ChatWidgetInput {
  config: AIChatbotConfig;
  visitor: ChatbotVisitor;
  /** The audiences the visitor reaches (`chatVisitorAudiences`). */
  levels: readonly ChatAudience[];
  language: string;
  /** The i18n instance the release's texts are registered in. */
  i18n: ChatI18nBundleTarget | null;
  /** The release rows read for these levels, undefined while reading. */
  rows: readonly unknown[] | undefined;
  readError: Error | null;
  host: ChatbotHost;
  /** The app's name (`appConfig.app.name`): the bot's `{{app}}` live value. */
  appName: string;
}

/**
 * The published bot's inputs, once per render: the store does the rest. It starts the bot once
 * per page, sees the visitor ({@link seeVisitor}), keeps the release read for these levels (its
 * texts registered, its tenant built), logs a problem once per reason (no release, a failed read,
 * a host missing a contract name: status `error`), shows the visitor's tree once ready (else the
 * last one stays, busy, with the facts it was shown for) and runs its engine
 * ({@link runEngine}: one per visitor, release, language and reload) with the conversation of
 * the visitor shown, their History, the turn queue, the router and proposals.
 *
 * @param input - Config, session, levels, language, release rows, host, translation and shell
 */
export function feedChatbot(input: ChatbotInput): void {
  const { config, visitor, levels, language, host, rows, readError } = input;
  const { bot } = config;
  lastInput = input;
  startOnce(config);
  // Who the visitor is to the bot: their audiences and status (once the host's facts are final).
  const access = [...levels, userStatusOf(config, host.facts)].join('\n');
  if (visitor.ready && host.ready) seeVisitor(bot, visitor.userId, access);

  // The release: kept once read for these levels (a session change resets the CRUD cache and its
  // key follows the session scope: a disabled query could come back empty, read as "no release").
  const key = chatReleaseKey(bot, language, levels);
  if (get().read?.key !== key && rows && rows.length > 0 && !readError && input.i18n) {
    const { release, error } = chatReleaseOf(rows, null);
    let tenant = null;
    if (release) {
      const document = chatTreeDocumentFromRelease(release);
      registerChatTreeMessages(document, input.i18n);
      tenant = chatTenantFromDocument(document);
    }
    setChatbot({ read: { key, release, tenant, error } });
  }
  const state = get();
  const kept = state.read?.key === key ? state.read : null;
  const { release, error } = kept ?? chatReleaseOf(rows, readError);
  const tenant = kept?.tenant ?? null;
  const problem = visitor.ready
    ? problemOf(
        release,
        error,
        kept === null && rows === undefined,
        host,
        bot,
        `levels ${levels.join(', ')}, ${language}`
      )
    : null;
  const runtime = problem ? 'failed' : 'loading';
  if (state.runtime !== runtime) setChatbot({ runtime });
  if (problem && state.reported !== problem.message) {
    setChatbot({ reported: problem.message });
    // The real cause (an adapter's `details.originalMessage` included) is in the log.
    handleError(problem, {
      userMessage: `Chatbot "${bot}" is not shown`,
      context: { bot, levels, language },
    });
  }

  // Ready once the store saw this visitor and their access and is not busy after a user change:
  // a release read meanwhile waits; then the one read by then runs.
  const ready =
    state.visitor === visitor.userId &&
    state.access === access &&
    !state.userChange &&
    !problem &&
    visitor.ready &&
    host.ready &&
    release !== null &&
    tenant !== null;
  const next: ChatbotShown | null =
    ready && release && tenant
      ? {
          release,
          tenant,
          userId: visitor.userId,
          facts: {
            ...host.facts,
            [CHATBOT_SESSION_FACTS.AUDIENCE]: release.audience,
          },
        }
      : problem
        ? null
        : state.shown;
  if (!sameShown(state.shown, next)) setChatbot({ shown: next });
  // Busy while a tree is on screen and the visitor's is not ready (nothing shown: not busy).
  const busy = next !== null && !ready;
  if (state.busy !== busy) setChatbot({ busy });
  const shown = get().shown;
  const queue = get().queue;
  if (!shown || !queue) return;

  const { release: shownRelease, userId } = shown;
  const user = `${shownRelease.audience}\n${userStatusOf(config, shown.facts)}`;
  const before = state.shown;
  const params = chatLiveParams(shownRelease.contract, host.params, input.appName);
  const tree = shownRelease.tree;
  const proposes = Object.values(tree.nodes).some((node) => node.kind === 'propose');
  const generates = Object.values(tree.nodes).some((node) => node.kind === 'generate');
  const translate = (text: ChatText) => translateChatText(input.t, text, params);
  const handoff = shownRelease.contract.actions.find((action) => action.handoff === true);
  const engineKey = [
    bot,
    shownRelease.version,
    user,
    shownRelease.language,
    userId ?? '',
    get().reloads,
  ].join('\n');
  runEngine(
    engineKey,
    {
      ...host.widget,
      launcher: false,
      avatar: getChatbotLauncher().avatar,
      headless: config.ui === 'headless',
      tenant: shown.tenant,
      facts: shown.facts,
      params,
      actions: closingActions(host.actions, input.shell),
      resolvers: host.lookups,
      cards: host.cards,
      contactAction: handoff?.name,
      actionLabels: Object.fromEntries(
        shownRelease.contract.actions.flatMap((action) =>
          action.label ? [[action.name, { key: action.label }]] : []
        )
      ),
      // Every typed message is routed (free text, a prompt's answer, a propose step's request);
      // a propose step also needs the proposals function.
      router: chatTreeTakesText(tree)
        ? createChatRouter(callChatRoute, () => translate)
        : undefined,
      propose: proposes
        ? createChatProposer(callChatPropose, () => language, shownRelease.contract.sources ?? [])
        : undefined,
      generate: generates
        ? createChatGenerator(callChatGenerate, {
            bot,
            version: shownRelease.version,
            language: shownRelease.language,
          })
        : undefined,
      faq:
        tree.knowledge === true
          ? createChatFaq(callChatFaq, { bot, language: shownRelease.language })
          : undefined,
      conversation: chatConversation({
        bot,
        userId,
        audience: shownRelease.audience,
        tree,
        userChanged:
          before !== null &&
          before !== shown &&
          `${before.release.audience}\n${userStatusOf(config, before.facts)}` !== user,
      }),
      history:
        userId === null
          ? undefined
          : {
              list: () => readChatConversations(bot, userId, { acted: true }),
              read: async (conversationId) =>
                chatMessagesFromTurns(await readChatConversation(bot, userId, conversationId)),
            },
      onNewConversation: () => queue.flush(),
      onTurn: (turn, context) =>
        queue.push({
          ...turn,
          ...context,
          audience: shownRelease.audience,
          page: window.location.pathname,
          language,
        }),
      translate,
    },
    input.open
  );
}
