// packages/features/ai/src/chatbot/route.ts

/**
 * @fileoverview Typed-text router (client side)
 * @description The engine's router for a published bot: the visitor's text and the current
 * candidates (their meanings translated in the visitor's language) go to the framework's route
 * function (`CHAT_ROUTE.FUNCTION`, `createChatRouteFunction` of `@donotdev/functions`), where Jev
 * picks one. The router is pure (the call is injected); `callChatRoute` is the framework's call,
 * through the app's `callable` provider (the bot's only server call).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_ROUTE, getProvider } from '@donotdev/core';
import type {
  ChatRouteCandidate,
  ChatRouteRequest,
  ChatRouteResult,
  ChatText,
} from '@donotdev/core';

import type { ChatRouter, ChatRouterCandidate } from './types';

/**
 * The route function's candidates: each engine candidate's id and its meaning in the visitor's
 * language, cut to the function's limits (`CHAT_ROUTE.INTENT_MAX`, at most
 * `CHAT_ROUTE.CANDIDATES_MAX` candidates, in order).
 *
 * @param candidates - The engine's candidates
 * @param translate - Translates a tenant text with the live values
 * @returns Request candidates
 */
export function buildChatRouteCandidates(
  candidates: readonly ChatRouterCandidate[],
  translate: (text: ChatText) => string
): ChatRouteCandidate[] {
  return candidates.slice(0, CHAT_ROUTE.CANDIDATES_MAX).map((candidate) => ({
    id: candidate.id,
    intent: translate(candidate.intent).slice(0, CHAT_ROUTE.INTENT_MAX),
  }));
}

/**
 * An engine router that asks the route function, on every message (the framework-reserved intents
 * are always candidates; the function also answers `outOfScope`, `unclear` and `abuse`). The
 * function's outcome (a candidate id, `CHAT_ROUTE.OUT_OF_SCOPE`, `UNCLEAR`, `ABUSE` or
 * `BLOCKED`), Jev's confidence (`null` for `BLOCKED`) and its cost (none when no Jev call was
 * made) pass through.
 *
 * @param call - Calls the route function (e.g. the `callable` provider)
 * @param translate - Read on every call: translates a tenant text with the current live values
 * @returns Router for `createChatEngine` / the widget
 */
export function createChatRouter(
  call: (request: ChatRouteRequest) => Promise<ChatRouteResult>,
  translate: () => (text: ChatText) => string
): ChatRouter {
  return async ({ text, candidates }) => {
    const result = await call({
      text: text.slice(0, CHAT_ROUTE.TEXT_MAX),
      candidates: buildChatRouteCandidates(candidates, translate()),
    });
    return {
      target: result.target,
      confidence: result.confidence,
      ...(result.cost ? { cost: result.cost } : {}),
    };
  };
}

/**
 * Calls the app's typed-text route function (`CHAT_ROUTE.FUNCTION`, `chatbot-route`) through the
 * app's `callable` provider (`getProvider('callable')`): no provider import. Rejects on failure
 * (the engine runs the node's error path and reports it).
 *
 * @param request - Text and candidates
 * @returns The outcome (candidate id, `outOfScope`, `unclear`, `abuse` or `blocked`) and the
 *   routing cost
 */
export function callChatRoute(
  request: ChatRouteRequest
): Promise<ChatRouteResult> {
  return getProvider('callable').call<ChatRouteRequest, ChatRouteResult>(
    CHAT_ROUTE.FUNCTION,
    request
  );
}
