// packages/features/ai/src/chatbot/generate.ts

/**
 * @fileoverview Freestyle replies (client side)
 * @description The engine's generator for a published bot: the shown release (bot, version,
 * language), the `generate` step's id and the visitor's message go to the framework's generate
 * function (`CHAT_GENERATE.FUNCTION`, `createChatGenerateFunction` of `@donotdev/functions`).
 * It reads the step from the release the caller may read, renders it, has the app's model write
 * the reply and Jev check it. The generator is pure (the call is injected); `callChatGenerate`
 * is the framework's call, through the app's `callable` provider.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_GENERATE, CHAT_ROUTE, getProvider } from '@donotdev/core';
import type { ChatGenerateRequest, ChatGenerateResult } from '@donotdev/core';

import type { ChatGenerator } from './types';

/**
 * The framework's generate call (`CHAT_GENERATE.FUNCTION`) through the app's `callable` provider.
 *
 * @param request - The release, the step, the visitor's text
 * @returns The reply, whether the check refused it, and the cost
 */
export function callChatGenerate(request: ChatGenerateRequest): Promise<ChatGenerateResult> {
  return getProvider('callable').call<ChatGenerateRequest, ChatGenerateResult>(
    CHAT_GENERATE.FUNCTION,
    request
  );
}

/** The release the visitor reads: what the generate function reads the step from. */
export interface ChatGenerateRelease {
  bot: string;
  version: number;
  language: string;
}

/**
 * The engine's generator: sends the release, the step's id and the visitor's text (cut to
 * `CHAT_ROUTE.TEXT_MAX`) to `call`.
 *
 * @param call - The generate call (`callChatGenerate`)
 * @param release - The release the visitor reads
 * @returns Generator for `ChatEngineConfig.generate`
 */
export function createChatGenerator(
  call: (request: ChatGenerateRequest) => Promise<ChatGenerateResult>,
  release: ChatGenerateRelease
): ChatGenerator {
  return async ({ nodeId, text }) => {
    const result = await call({ ...release, nodeId, text: text.slice(0, CHAT_ROUTE.TEXT_MAX) });
    return { text: result.text, refused: result.refused, cost: result.cost };
  };
}
