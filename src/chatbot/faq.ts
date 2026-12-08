// packages/features/ai/src/chatbot/faq.ts

/**
 * @fileoverview Knowledge answers (client side)
 * @description The engine's knowledge matcher for a published bot (the reserved `faq` intent,
 * `ChatTree.knowledge`): the bot, the shown release's language and the visitor's message go to
 * the framework's faq function (`CHAT_KNOWLEDGE.FAQ_FUNCTION`, `createChatFaqFunction` of
 * `@donotdev/functions`). It reads the knowledge entries the caller may read and has Jev pick
 * the matching one. The browser never sends entries. The matcher is pure (the call is
 * injected); `callChatFaq` is the framework's call, through the app's `callable` provider.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_KNOWLEDGE, CHAT_ROUTE, getProvider } from '@donotdev/core';
import type { ChatFaqRequest, ChatFaqResult } from '@donotdev/core';

import type { ChatFaq } from './types';

/**
 * The framework's faq call (`CHAT_KNOWLEDGE.FAQ_FUNCTION`) through the app's `callable` provider.
 *
 * @param request - The bot, the visitor's text and language
 * @returns The matched entry (or null), Jev's confidence and the cost
 */
export function callChatFaq(request: ChatFaqRequest): Promise<ChatFaqResult> {
  return getProvider('callable').call<ChatFaqRequest, ChatFaqResult>(
    CHAT_KNOWLEDGE.FAQ_FUNCTION,
    request
  );
}

/**
 * The engine's knowledge matcher: sends the bot, the language and the visitor's text (cut to
 * `CHAT_ROUTE.TEXT_MAX`) to `call`.
 *
 * @param call - The faq call (`callChatFaq`)
 * @param bot - The bot (tenant id) and the language of the release the visitor reads
 * @returns Matcher for `ChatEngineConfig.faq`
 */
export function createChatFaq(
  call: (request: ChatFaqRequest) => Promise<ChatFaqResult>,
  bot: { bot: string; language: string }
): ChatFaq {
  return async ({ text }) => {
    const result = await call({ ...bot, text: text.slice(0, CHAT_ROUTE.TEXT_MAX) });
    return {
      match: result.match,
      confidence: result.confidence,
      ...(result.cost ? { cost: result.cost } : {}),
    };
  };
}
