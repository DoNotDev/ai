'use client';
// packages/features/ai/src/chatbot/react/usePacedState.ts

/**
 * @fileoverview usePacedState hook
 * @description The engine state as the chat window shows it, typed at a human pace (owner
 * decision 2026-12-02, C3): a new bot message waits behind the typing dots for its typing time
 * ({@link getPaceDelay}) before it shows. While a message waits, the window sees the engine as
 * `running` (typing dots, replies and sending held, nothing announced yet), with the transcript
 * cut before it. The engine itself is untouched: other channels stay instant.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useReducer, useState } from 'react';

import type { ChatText } from '@donotdev/core';

import type { ChatEngineState } from '../types';
import { getPaceDelay, getRevealTimes, getShownCount } from './helpers';

/**
 * The paced view of the engine state: messages whose typing time has not run out are held back,
 * and the status reads `running` while one is. A shown message never hides again (a lookup's
 * bubble shows at once and later fills in place); a new conversation starts the count over.
 *
 * @param state - The engine state
 * @param translate - Tenant text to the visitor's language (the typing time follows its length)
 * @returns The state the window renders
 */
export function usePacedState(
  state: ChatEngineState,
  translate: (text: ChatText) => string
): ChatEngineState {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const [shown, setShown] = useState({
    conversationId: state.conversationId,
    count: 0,
  });

  const times = getRevealTimes(state.messages, (message) =>
    getPaceDelay(message, translate)
  );
  const due = getShownCount(times, Date.now());
  const sameConversation =
    shown.conversationId === state.conversationId &&
    shown.count <= state.messages.length;
  const count = sameConversation ? Math.max(due, shown.count) : due;
  const nextAt = count < state.messages.length ? times[count] : undefined;

  useEffect(() => {
    if (shown.conversationId !== state.conversationId || shown.count !== count) {
      setShown({ conversationId: state.conversationId, count });
    }
  }, [shown, state.conversationId, count]);

  // Wake up when the next held message is due.
  useEffect(() => {
    if (nextAt === undefined) return;
    const timer = window.setTimeout(tick, Math.max(0, nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextAt, count]);

  if (count === state.messages.length) return state;
  return {
    ...state,
    messages: state.messages.slice(0, count),
    status: 'running',
  };
}
