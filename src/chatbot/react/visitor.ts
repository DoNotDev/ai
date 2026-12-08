'use client';
// packages/features/ai/src/chatbot/react/visitor.ts

/**
 * @fileoverview The visitor's session for the bot
 * @description Which access rules the visitor passes (`can.navigate`, the page-access check),
 * and their id, from `@donotdev/auth` (an optional peer, imported synchronously: the bundler
 * aliases it to an empty module when the app does not install it, see GRACEFUL_DEGRADATION.md).
 * Without it (a public app) every visitor passes no rule: they are `public`, and the bot still
 * works.
 *
 * @version 0.2.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import * as authModule from '@donotdev/auth';
import { FEATURE_STATUS } from '@donotdev/core';
import type { AuthAPI, ChatAudienceRule } from '@donotdev/core';

// why: @donotdev/auth is an optional peer — the bundler aliases it to an empty module when absent
const realUseAuth = authModule?.useAuth as
  | (<K extends keyof AuthAPI>(key: K) => AuthAPI[K])
  | undefined;

/** The visitor's session, as the bot needs it. */
export interface ChatbotVisitor {
  /**
   * Whether the visitor passes an audience's rule: `can.navigate(rule)` (role and tier
   * hierarchy of the page-access rules). Always false without `@donotdev/auth`.
   */
  passes: (rule: ChatAudienceRule) => boolean;
  /** The signed-in visitor's id (their chat history), null when signed out. */
  userId: string | null;
  /** False while the session is still being read (the bot waits). */
  ready: boolean;
}

/** Without `@donotdev/auth`: a visitor who passes no rule (`public`). */
const PUBLIC_VISITOR: ChatbotVisitor = {
  passes: () => false,
  userId: null,
  ready: true,
};

/**
 * The visitor's rule check and id (the decision is made once, at module load: the hook order
 * never changes). Re-renders when the session's user, profile or subscription changes.
 *
 * @returns Session, `ready` once the session is known
 */
export function useChatbotVisitor(): ChatbotVisitor {
  if (!realUseAuth) return PUBLIC_VISITOR;
  const status = realUseAuth('status');
  const signedIn = realUseAuth('isAuthenticated');
  const user = realUseAuth('user');
  const can = realUseAuth('can');
  return {
    passes: (rule) => can.navigate(rule),
    userId: signedIn && user ? user.id : null,
    ready: status !== FEATURE_STATUS.INITIALIZING,
  };
}
