// packages/features/ai/src/chatbot/claim.ts

/**
 * @fileoverview Sign-in claim (client side)
 * @description A visitor who signs in mid-chat keeps the guest conversation open in their browser:
 * the framework's claim function (`CHAT_CLAIM.FUNCTION`, `createChatClaimFunction` of
 * `@donotdev/functions`) sets the account on that conversation's guest turns. Called through the
 * app's `callable` provider (no provider import).
 *
 * @version 0.1.0
 * @since 0.3.6
 * @author AMBROISE PARK Consulting
 */

import { CHAT_CLAIM, getProvider } from '@donotdev/core';
import type { ChatClaimRequest, ChatClaimResult } from '@donotdev/core';

/**
 * Claims the guest conversation the browser holds (the bot store's guest copy) for the signed-in caller (`CHAT_CLAIM.FUNCTION`,
 * `chatbot-claim`). Its id is the proof: a random UUID that never left the browser. Resolves
 * `{ claimed: false }` when one of its turns belongs to another account (nothing changed);
 * rejects on failure (no session, rate limit, database error).
 *
 * @param conversationId - The guest copy's conversation id (`engine.state.conversationId`)
 * @returns Whether the conversation's guest turns are now the account's
 *
 * @example
 * ```ts
 * const { claimed } = await callChatClaim(engine.state.conversationId);
 * ```
 */
export function callChatClaim(
  conversationId: string
): Promise<ChatClaimResult> {
  return getProvider('callable').call<ChatClaimRequest, ChatClaimResult>(
    CHAT_CLAIM.FUNCTION,
    { conversationId }
  );
}
