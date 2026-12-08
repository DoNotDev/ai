// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ChatTreeDocument } from '@donotdev/core';
import { getI18nInstance } from '@donotdev/core';

import { useChatTreeTenant } from '../useChatTreeTenant';

const doc: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'publishedBot',
  version: 3,
  tree: {
    version: 1,
    welcome: { public: 'hi' },
    nodes: {
      hi: { kind: 'message', text: { key: 'greet.hi', params: { name: 'x' } } },
    },
  },
  messages: {
    en: { 'greet.hi': 'Hello {{name}}' },
    fr: { 'greet.hi': 'Bonjour {{name}}' },
  },
  config: { tone: 'warm' },
};

describe('useChatTreeTenant', () => {
  it('registers the published texts in the tenant namespace, then returns the tenant', async () => {
    const { result, rerender } = renderHook(({ d }) => useChatTreeTenant(d), {
      initialProps: { d: null as ChatTreeDocument | null },
    });
    expect(result.current).toBeNull();

    rerender({ d: doc });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current).toEqual({
      id: 'shop',
      namespace: 'publishedBot',
      tree: doc.tree,
      config: { tone: 'warm' },
      treeVersion: 3,
    });
    const i18n = getI18nInstance();
    // Bundles for every language of the document (this test app only runs English).
    expect(i18n.getResourceBundle('fr', 'publishedBot')).toEqual({
      'greet.hi': 'Bonjour {{name}}',
    });
    expect(
      i18n.getFixedT('en', 'publishedBot')('greet.hi', { name: 'Léa' })
    ).toBe('Hello Léa');

    // A new version: null until its texts are registered, then the new tenant.
    const next = {
      ...doc,
      version: 4,
      messages: { en: { 'greet.hi': 'Hey {{name}}' } },
    };
    rerender({ d: next });
    await waitFor(() => expect(result.current?.tree).toBe(next.tree));
    expect(
      i18n.getFixedT('en', 'publishedBot')('greet.hi', { name: 'Léa' })
    ).toBe('Hey Léa');
  });
});
