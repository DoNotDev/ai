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

  describe('upload', () => {
    const target = { url: 'https://storage.test/put?sig=1', headers: { 'Content-Type': 'image/jpeg' }, credentials: 'omit' as const };
    const file = new File([new Uint8Array(3)], 'a.jpg', { type: 'image/jpeg' });
    afterEach(() => vi.unstubAllGlobals());

    it('is a plain PUT of the file to the signed URL with the target headers, no credentials', async () => {
      const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await createCallableTransport().upload(target, file);
      expect(fetchMock).toHaveBeenCalledWith(target.url, {
        method: 'PUT',
        body: file,
        headers: target.headers,
        credentials: 'omit',
      });
      // never the ai function
      expect(call).not.toHaveBeenCalled();
    });

    it('throws a DoNotDevError when the storage refuses or cannot be reached', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
      const refused = await createCallableTransport().upload(target, file).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(DoNotDevError);
      expect(refused).toMatchObject({ code: 'unavailable' });

      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
      await expect(createCallableTransport().upload(target, file)).rejects.toBeInstanceOf(DoNotDevError);
    });
  });

  it('a custom function name; the provider\'s errors reach the store unchanged', async () => {
    const refused = new DoNotDevError('refused', 'unknown', { details: { serverCode: 'forbidden' } });
    call.mockRejectedValueOnce(refused);
    await expect(createCallableTransport('bot').route({ contextId: 'c', language: 'fr', text: 'x' })).rejects.toBe(refused);
    expect(call.mock.calls[0]?.[0]).toBe('bot/route');
  });
});
