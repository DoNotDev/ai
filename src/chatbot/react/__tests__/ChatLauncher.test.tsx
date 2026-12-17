// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatLauncher.test.tsx
// The framework's header avatar is sized by the bot's own scale (`--chat-control`, the header
// buttons' size). It read a removed token (`--icon-lg`): the box fell back to `auto`, the 60% bot
// icon to an SVG's default 300×150, and the header's buttons left the panel (admin test pane).

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultChatAvatar } from '../ChatLauncher';

afterEach(cleanup);

describe('defaultChatAvatar', () => {
  it('sizes the header avatar with the header buttons token, never an app token', () => {
    const { container } = render(
      <>{defaultChatAvatar({ speaking: false, open: true, placement: 'header', t: (key) => key })}</>
    );
    const style = (container.firstElementChild as HTMLElement).getAttribute('style') ?? '';
    expect(style).toContain('width: var(--chat-control)');
    expect(style).toContain('height: var(--chat-control)');
    expect(style).not.toContain('--icon-lg');
  });
});
