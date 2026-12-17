'use client';
// packages/features/ai/src/chatbot/react/visitor.ts

/**
 * @fileoverview The visitor's account id for the bot
 * @description The signed-in visitor's id from `@donotdev/auth` (an optional peer, imported
 * synchronously by name: the bundler resolves it to `undefined` names when the app does not
 * install it, see GRACEFUL_DEGRADATION.md), handed to the chatbot store (`setUser`): a user change makes the store
 * read the server's list again (the server's adoption rule decides the context). Nothing else:
 * what the visitor may use is the server's. Without auth every visitor is a guest.
 *
 * @version 0.3.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import { useAuth } from '@donotdev/auth';
import { FEATURE_STATUS } from '@donotdev/core';
import type { AuthAPI } from '@donotdev/core';

// why: @donotdev/auth is an optional peer — a named import (never a namespace) that is undefined when absent
const realUseAuth = useAuth as
  | (<K extends keyof AuthAPI>(key: K) => AuthAPI[K])
  | undefined;

/** Without `@donotdev/auth`: always a guest. */
const useGuest = (): string | null | undefined => null;

/** With `@donotdev/auth`: the signed-in user's id, null when signed out, undefined while the session loads. */
function useAuthUserId(): string | null | undefined {
  // a guaranteed hook: realUseAuth is checked once at module load
  const status = realUseAuth!('status');
  const signedIn = realUseAuth!('isAuthenticated');
  const user = realUseAuth!('user');
  if (status === FEATURE_STATUS.INITIALIZING) return undefined;
  return signedIn && user ? user.id : null;
}

/**
 * The visitor's account id: null for a guest, undefined while the session is still being read
 * (the decision is made once, at module load: the hook order never changes).
 */
export const useChatbotUserId: () => string | null | undefined = realUseAuth
  ? useAuthUserId
  : useGuest;
