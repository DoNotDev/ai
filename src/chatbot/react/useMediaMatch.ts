// packages/features/ai/src/chatbot/react/useMediaMatch.ts

/**
 * @fileoverview Media query hook of the chat widget
 * @description Whether a media query matches, kept in sync (`useSyncExternalStore`); false
 * during the server render and hydration (the widget renders on the client only).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useSyncExternalStore } from 'react';

const onServer = () => false;

/** One stable subscribe function per query (a new one each render would resubscribe). */
const subscribers = new Map<string, (onChange: () => void) => () => void>();

function subscriberOf(query: string) {
  let subscribe = subscribers.get(query);
  if (!subscribe) {
    subscribe = (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    };
    subscribers.set(query, subscribe);
  }
  return subscribe;
}

/**
 * Whether `query` matches (e.g. `COMPACT_QUERY`, `TOUCH_QUERY`), re-rendering when it changes.
 *
 * @param query - Media query
 * @returns True when it matches; false on the server
 */
export function useMediaMatch(query: string): boolean {
  return useSyncExternalStore(
    subscriberOf(query),
    () => window.matchMedia(query).matches,
    onServer
  );
}
