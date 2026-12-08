// packages/features/ai/src/chatbot/react/__tests__/resetChatbotStore.ts
// The bot's store outlives mounts (the engine, the published bot's queue and state, the persisted
// part): each test starts from an empty store and an empty `localStorage`, after the previous
// test's queued turns were sent (no turn of one test reaches the next one's mocks).

import { useChatbotStore } from '../../useChatbot';
import type { ChatbotStoreState } from '../../useChatbot';

/** What lives in memory only (the engine, the published bot's state): a new page starts without it. */
const MEMORY: Partial<ChatbotStoreState> = {
  runtime: 'none',
  engine: null,
  engineKey: null,
  tenant: null,
  conversation: null,
  opening: false,
  facts: {},
  options: null,
  stopEngine: null,
  translate: null,
  history: null,
  open: false,
  closedAt: null,
  entry: null,
  queue: null,
  read: null,
  shown: null,
  visitor: undefined,
  access: undefined,
  claim: null,
  userChangeDelayMs: 0,
  userChange: false,
  reloads: 0,
  reported: null,
};

/** Sends the queued turns and stops the engine (what a page leaving does). */
async function leavePage(): Promise<void> {
  const { queue, stopEngine } = useChatbotStore.getState();
  await queue?.flush();
  stopEngine?.();
}

/** Sends the queued turns, stops the engine, empties the store and `localStorage`. */
export async function resetChatbotStore(): Promise<void> {
  await leavePage();
  useChatbotStore.setState({
    ...MEMORY,
    busy: false,
    teaser: null,
    panelMounted: false,
    guest: {},
    stash: {},
    notice: {},
  });
  window.localStorage.clear();
}

/**
 * A page load in the same browser: what lived in memory is gone, the persisted part stays
 * (`localStorage`); the queued turns were sent first.
 */
export async function loadNewPage(): Promise<void> {
  await leavePage();
  useChatbotStore.setState(MEMORY);
}
