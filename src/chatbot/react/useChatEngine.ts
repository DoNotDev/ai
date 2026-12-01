'use client';
// packages/features/ai/src/chatbot/react/useChatEngine.ts

/**
 * @fileoverview useChatEngine hook
 * @description Binds a headless chat engine to React and to the bot's store: one engine per
 * mount, facts kept in sync, state through `useSyncExternalStore`, the engine attached to
 * `useChatbotStore` (so `useChatbot(key)` reads it) and the window's open state recorded (unread
 * count).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { ChatFacts, ChatFactValue, ChatText } from '@donotdev/core';

import { createChatEngine } from '../engine';
import { attachChatEngine, setChatbotOpen } from '../useChatbot';
import type {
  ChatEngine,
  ChatEngineConfig,
  ChatEngineSnapshot,
  ChatEngineState,
} from '../types';
import { changedFacts, sameFacts, translateChatText } from './helpers';
import type { ChatTextParams } from './helpers';
import { useChatShell } from './shell';

/** Configuration of {@link useChatEngine}: the engine config without `channel` (always `'web'`). */
export interface UseChatEngineConfig extends Omit<ChatEngineConfig, 'channel'> {
  /** Fact names whose change restarts the conversation (e.g. `['signedIn','proStatus']`). */
  restartOnFacts?: readonly string[];
  /**
   * Keep the conversation across page loads. `true`: this tab (`sessionStorage`, key
   * `dndev-chatbot:<tenantId>`). A {@link ChatConversationStore}: the app's storage, e.g. a table
   * keyed by the signed-in user, so the conversation resumes on another device. Restored on
   * mount when the `restartOnFacts` values are the same and the tree did not change, else
   * discarded. Default false.
   */
  persist?: boolean | ChatConversationStore;
  /**
   * Live values of tenant texts by placeholder name (`{ minimum: '€30', carriers: ['DHL', 'UPS'] }`):
   * values the tree cannot hold (formatted amounts, translated lists). Every tenant text is
   * translated with `{ ...params, ...text.params }` (the tree's own params win). Read on every
   * render: changing it updates the texts and never restarts the conversation. The engine does
   * not see it.
   */
  params?: ChatTextParams;
}

/**
 * Where a persisted conversation lives (string values, one key per tenant). Methods may be
 * synchronous or return promises. `save` runs on every settled state change: debounce or batch
 * it in a remote store. Failures are logged, never thrown into the widget.
 */
export interface ChatConversationStore {
  load(key: string): string | null | Promise<string | null>;
  save(key: string, value: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
}

/** The default store: this tab's `sessionStorage`. */
const sessionStore: ChatConversationStore = {
  load: (key) => window.sessionStorage.getItem(key),
  save: (key, value) => window.sessionStorage.setItem(key, value),
  remove: (key) => window.sessionStorage.removeItem(key),
};

/** Runs a store call, logging a failure (sync throw or rejected promise). */
function settle<T>(call: () => T | Promise<T>, onValue?: (value: T) => void): void {
  try {
    const result = call();
    if (result instanceof Promise) {
      result.then(onValue, (error: unknown) =>
        console.error('[ChatBot] conversation store failed', error)
      );
    } else {
      onValue?.(result);
    }
  } catch (error) {
    console.error('[ChatBot] conversation store failed', error);
  }
}

/** `sessionStorage` key prefix (+ tenant id) of a persisted conversation. */
export const CHAT_PERSIST_PREFIX = 'dndev-chatbot:';

interface PersistedConversation {
  /** `restartOnFacts` values when saved. */
  facts: Record<string, ChatFactValue>;
  snapshot: ChatEngineSnapshot;
}

const pickFacts = (
  names: readonly string[],
  facts: ChatFacts
): Record<string, ChatFactValue> =>
  Object.fromEntries(names.map((name) => [name, facts[name] ?? null]));

/** Return of {@link useChatEngine}. */
export interface UseChatEngineReturn {
  engine: ChatEngine;
  state: ChatEngineState;
  /** Translates a tenant text with the live `params` (see {@link translateChatText}). */
  translate: (text: ChatText) => string;
}

/**
 * Creates one engine per mount (channel `'web'`), syncs facts on change (compared by value),
 * restarts when a `restartOnFacts` value changes and the conversation already started, and
 * with `persist` keeps the conversation across page loads (`sessionStorage` or an app store).
 * Does not start: call `engine.start()` (the widget starts on first open). `translate` turns a
 * tenant text into the visitor's language with the live `params`, for custom renderers.
 *
 * Tenant, resolvers, actions, router and callbacks are read once, when the engine is created.
 * The engine is attached to the bot's store while mounted (one bot per app: `useChatbot(key)`
 * reads it).
 *
 * @example
 * ```tsx
 * const { engine, state, translate } = useChatEngine({
 *   tenant,
 *   facts: { signedIn },
 *   restartOnFacts: ['signedIn'],
 *   params: { minimum: formatPrice(30) },
 * });
 * ```
 */
export function useChatEngine(config: UseChatEngineConfig): UseChatEngineReturn {
  const [engine] = useState(() => {
    const {
      restartOnFacts: _restartOnFacts,
      persist: _persist,
      params: _params,
      ...engineConfig
    } = config;
    return createChatEngine({ ...engineConfig, channel: 'web' });
  });
  const state = useSyncExternalStore(
    engine.subscribe,
    engine.getState,
    engine.getState
  );

  const appliedFacts = useRef<ChatFacts>(config.facts);

  // Persistence: restore once on mount (client only), then save every settled state.
  // The store is read once, like the rest of the config.
  const [store] = useState<ChatConversationStore | null>(() =>
    config.persist === true ? sessionStore : config.persist || null
  );
  const tenantId = config.tenant.id;
  const restartNames = useRef(config.restartOnFacts ?? []);
  useEffect(() => {
    if (!store) return;
    const key = `${CHAT_PERSIST_PREFIX}${tenantId}`;
    let active = true;
    const apply = (raw: string | null) => {
      // The visitor may have started a new conversation while a remote store was loading.
      if (!active || raw === null || engine.getState().status !== 'idle') return;
      try {
        const saved = JSON.parse(raw) as PersistedConversation;
        const current = pickFacts(restartNames.current, appliedFacts.current);
        const sameFacts = restartNames.current.every(
          (name) => saved.facts[name] === current[name]
        );
        if (sameFacts) engine.restore(saved.snapshot);
        else settle(() => store.remove(key));
      } catch (error) {
        // A stored conversation of another tree or format: dropped, a new one starts.
        console.error('[ChatBot] saved conversation discarded', error);
        settle(() => store.remove(key));
      }
    };
    settle(() => store.load(key), apply);
    const unsubscribe = engine.subscribe(() => {
      const snapshot = engine.snapshot();
      if (!snapshot) return;
      const saved: PersistedConversation = {
        facts: pickFacts(restartNames.current, appliedFacts.current),
        snapshot,
      };
      settle(() => store.save(key, JSON.stringify(saved)));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [engine, store, tenantId]);
  useEffect(() => {
    const previous = appliedFacts.current;
    if (sameFacts(previous, config.facts)) return;
    appliedFacts.current = config.facts;
    engine.setFacts(config.facts);
    if (
      config.restartOnFacts &&
      engine.getState().status !== 'idle' &&
      changedFacts(config.restartOnFacts, previous, config.facts)
    ) {
      engine.restart().catch((error: unknown) => {
        console.error('[ChatBot] restart on facts change failed', error);
      });
    }
  });

  const shell = useChatShell();
  const { t } = shell.useTranslation(config.tenant.namespace);
  const translate = (text: ChatText) =>
    translateChatText((key, options) => t(key, options), text, config.params);
  const latestTranslate = useRef(translate);
  latestTranslate.current = translate;

  // One bot per app: the store exposes this engine to `useChatbot(key)` while mounted.
  useEffect(
    () => attachChatEngine(engine, (text) => latestTranslate.current(text)),
    [engine]
  );
  const open = shell.useOpen();
  useEffect(() => setChatbotOpen(open), [open]);

  return { engine, state, translate };
}
