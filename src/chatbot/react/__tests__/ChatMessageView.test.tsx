// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatMessageView.test.tsx
// A stored conversation read by an app without the card renderer of a kind (owner 2026-12-14: « it
// should degrade, not crash »): the transcript shows the items' labels as lines of the bubble; the
// live widget keeps failing loud (a missing renderer there is a setup bug).

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatMessage } from '@donotdev/core';

import { ChatMessageView } from '../ChatMessageView';

afterEach(cleanup);

const message: ChatMessage = {
  id: 'm1',
  actor: 'bot',
  at: '2026-12-14T10:00:00.000Z',
  text: 'Here you go',
  content: {
    cards: {
      kind: 'product',
      items: [
        { id: 'p1', name: 'Serum', slug: 'serum', brandId: 'b' },
        { id: 'p2', title: 'Cream' },
        { id: 'p3' },
        { name: 42 },
      ],
    },
    group: { id: 'b', label: 'Brand B', card: { id: 'b' } },
  },
};

const view = (transcript?: boolean) => (
  <ChatMessageView
    message={message}
    layout={{ groupStart: true }}
    cards={undefined}
    steps={undefined}
    speaker="Bot"
    language="en"
    locked
    transcript={transcript}
  />
);

describe('ChatMessageView with no card renderer', () => {
  it('a transcript shows the group label then the items (name, title, else id) in the bubble and does not throw', () => {
    render(view(true));
    const text = document.querySelector('article')!.textContent!;
    expect(text).toContain('Here you go');
    const at = (label: string) => text.indexOf(label);
    expect(at('Brand B')).toBeGreaterThan(at('Here you go'));
    expect(at('Serum')).toBeGreaterThan(at('Brand B'));
    expect(at('Cream')).toBeGreaterThan(at('Serum'));
    expect(at('p3')).toBeGreaterThan(at('Cream'));
    expect(text).not.toContain('42');
  });

  it('the live widget still throws: a missing renderer is a setup bug', () => {
    const error = console.error;
    console.error = () => undefined;
    try {
      expect(() => render(view())).toThrow('no card renderer for kind "product"');
    } finally {
      console.error = error;
    }
  });
});
