// packages/features/ai/src/chatbot/propose.ts

/**
 * @fileoverview Scored proposals (client side)
 * @description The call a `propose` step makes: the visitor's texts and the step's source, cut and
 * max go to the framework's proposals function (`CHAT_PROPOSE.FUNCTION`,
 * `createChatProposeFunction` of `@donotdev/functions`), where Jev scores the source's items;
 * {@link createChatProposer} turns the answer into the step's cards (the contract source's card
 * kinds).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_PROPOSE, CHAT_ROUTE, getProvider } from '@donotdev/core';
import type {
  ChatContractSource,
  ChatProposeRequest,
  ChatProposeResult,
} from '@donotdev/core';

import type { ChatProposer } from './types';

/**
 * Calls the app's proposals function (`CHAT_PROPOSE.FUNCTION`, `chatbot-propose`) through the
 * app's `callable` provider (`getProvider('callable')`): no provider import. Rejects on failure,
 * a source refusal included (HTTP 403 `{ error: code }`): the step runs its `onError`.
 *
 * @param request - Source, texts, cut, max and language
 * @returns Items best first, the best group (or null) and the call's cost (null without a call)
 */
export function callChatPropose(
  request: ChatProposeRequest
): Promise<ChatProposeResult> {
  return getProvider('callable').call<ChatProposeRequest, ChatProposeResult>(
    CHAT_PROPOSE.FUNCTION,
    request
  );
}

/**
 * An engine proposer that asks the proposals function: the step's request in the visitor's
 * language, the answer as cards of the contract source (`card` for the items, `groupCard` for
 * the best group; no group card, no group). Pure: the call is injected.
 *
 * @param call - Calls the proposals function (e.g. {@link callChatPropose})
 * @param language - Read on every call: the visitor's language
 * @param sources - The contract's sources (`ChatHostContract.sources`)
 * @returns Proposer for `createChatEngine` / the widget
 * @throws {Error} On a call for a source the contract does not declare
 */
export function createChatProposer(
  call: (request: ChatProposeRequest) => Promise<ChatProposeResult>,
  language: () => string,
  sources: readonly ChatContractSource[]
): ChatProposer {
  return async ({ source, texts, cut, max }) => {
    const declared = sources.find((entry) => entry.name === source);
    if (!declared) {
      throw new Error(`Chatbot propose step: source "${source}" is not in the contract`);
    }
    const result = await call({
      source,
      texts: texts.map((text) => text.slice(0, CHAT_ROUTE.TEXT_MAX)),
      cut,
      max,
      language: language(),
    });
    return {
      card: declared.card,
      items: result.items.map((item) => item.card),
      group:
        result.group && declared.groupCard
          ? { label: result.group.label, card: declared.groupCard, item: result.group.card }
          : null,
      ...(result.cost ? { cost: result.cost } : {}),
    };
  };
}
