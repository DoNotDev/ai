// packages/features/ai/src/chatbot/store/transport.ts

/**
 * @fileoverview The chatbot store's transport over the app's `callable` provider
 * @description Reaches the one deployed `ai` function (`AI_ROUTE.FUNCTION`) at its paths:
 * `ai/list`, `ai/route` and `ai/<capability>`, through `getProvider('callable')` (no provider
 * import); a picked file goes straight to the storage URL the server signed (`upload`). A write's idempotency key is passed as the call's `idempotencyKey` option; each provider
 * sends it the way its transport can (header or body field, see `CallableOptions`). Failures are the provider's own
 * `DoNotDevError` (the server's code in `details.serverCode`), read by the store.
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { AI_ROUTE, DoNotDevError, ERROR_CODES, getProvider } from '@donotdev/core';

import type { ChatbotTransport } from './types';

/**
 * The framework's chatbot transport: the app's `callable` provider, the `ai` function's paths.
 * The provider is read on each call (configured at app startup, after this module loads).
 *
 * @param functionName - The deployed function (default `AI_ROUTE.FUNCTION`, `ai`)
 * @returns Transport for the chatbot store's `configure`
 */
export function createCallableTransport(
  functionName: string = AI_ROUTE.FUNCTION
): ChatbotTransport {
  const path = (name: string) => `${functionName}/${name}`;
  return {
    list: (request) => getProvider('callable').call(path('list'), request),
    route: (request) => getProvider('callable').call(path('route'), request),
    call: (name, body, idempotencyKey) =>
      getProvider('callable').call(
        path(name),
        body,
        idempotencyKey ? { idempotencyKey } : undefined
      ),
    upload: async (target, file) => {
      // the storage's signed URL, not the `ai` function: a plain PUT of the bytes
      const sent = await fetch(target.url, {
        method: 'PUT',
        body: file,
        headers: target.headers,
        credentials: target.credentials,
      }).catch(() => null);
      if (!sent?.ok)
        throw new DoNotDevError(
          'The file could not be uploaded',
          ERROR_CODES.UNAVAILABLE,
          sent ? { details: { status: sent.status } } : undefined
        );
    },
  };
}
