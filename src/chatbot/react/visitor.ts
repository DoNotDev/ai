'use client';
// packages/features/ai/src/chatbot/react/visitor.ts

/**
 * @fileoverview The visitor's session facts
 * @description Role, subscription tier and signed-in state of the visitor, from `@donotdev/auth`
 * (an optional peer, imported synchronously: the bundler aliases it to an empty module when the
 * app does not install it, see GRACEFUL_DEGRADATION.md). Without it (a public app) every visitor
 * is a guest on the free tier: the bot still works.
 *
 * @version 0.1.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import * as authModule from '@donotdev/auth';
import {
  FEATURE_STATUS,
  SUBSCRIPTION_TIERS,
  USER_ROLES,
} from '@donotdev/core';
import type { AuthAPI } from '@donotdev/core';

// why: @donotdev/auth is an optional peer — the bundler aliases it to an empty module when absent
const realUseAuth = authModule?.useAuth as
  | (<K extends keyof AuthAPI>(key: K) => AuthAPI[K])
  | undefined;

/** The visitor's session facts. */
export interface ChatbotVisitor {
  /** Role (`USER_ROLES`): `guest` when signed out or without `@donotdev/auth`. */
  role: string;
  /** Subscription tier (`SUBSCRIPTION_TIERS`): `free` when signed out or without `@donotdev/auth`. */
  tier: string;
  signedIn: boolean;
  /** False while the session is still being read (the bot waits). */
  ready: boolean;
}

/** Without `@donotdev/auth`: a guest on the free tier. */
const PUBLIC_VISITOR: ChatbotVisitor = {
  role: USER_ROLES.GUEST,
  tier: SUBSCRIPTION_TIERS.FREE,
  signedIn: false,
  ready: true,
};

/**
 * The visitor's role, tier and signed-in state (the decision is made once, at module load: the
 * hook order never changes).
 *
 * @returns Session facts, `ready` once the session is known
 */
export function useChatbotVisitor(): ChatbotVisitor {
  if (!realUseAuth) return PUBLIC_VISITOR;
  const status = realUseAuth('status');
  const signedIn = realUseAuth('isAuthenticated');
  const role = realUseAuth('userRole');
  const tier = realUseAuth('userTier');
  return {
    role,
    tier,
    signedIn,
    ready: status !== FEATURE_STATUS.INITIALIZING,
  };
}
