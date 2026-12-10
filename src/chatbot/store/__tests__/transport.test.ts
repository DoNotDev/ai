// packages/features/ai/src/chatbot/store/__tests__/transport.test.ts

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureProviders, DoNotDevError, resetProviders } from '@donotdev/core';

import { createCallableTransport } from '../transport';

describe('createCallableTransport', () => {
  const call = vi.fn();

  beforeEach(() => {
    resetProviders();
    call.mockReset();
    configureProviders({ callable: { call } } as unknown as Parameters<typeof configureProviders>[0]);
  });
  afterEach(() => resetProviders());

  it('reaches the ai function paths; the key is the idempotencyKey option', async () => {
    call.mockResolvedValue({ resultType: 'complete', structuredContent: {} });
    const transport = createCallableTransport();
    await transport.list({ contextId: null, language: 'fr' });
    await transport.route({ contextId: 'c', language: 'fr', text: 'hi' });
    await transport.call('problem', { contextId: 'c', language: 'fr', arguments: { a: 1 } }, 'k-1');
    await transport.call('search', { contextId: 'c', language: 'fr', arguments: {} });
    expect(call.mock.calls).toEqual([
      ['ai/list', { contextId: null, language: 'fr' }],
      ['ai/route', { contextId: 'c', language: 'fr', text: 'hi' }],
      ['ai/problem', { contextId: 'c', language: 'fr', arguments: { a: 1 } }, { idempotencyKey: 'k-1' }],
      ['ai/search', { contextId: 'c', language: 'fr', arguments: {} }, undefined],
    ]);
  });

  it('a custom function name; the provider\'s errors reach the store unchanged', async () => {
    const refused = new DoNotDevError('refused', 'unknown', { details: { serverCode: 'forbidden' } });
    call.mockRejectedValueOnce(refused);
    await expect(createCallableTransport('bot').route({ contextId: 'c', language: 'fr', text: 'x' })).rejects.toBe(refused);
    expect(call.mock.calls[0]?.[0]).toBe('bot/route');
  });
});
