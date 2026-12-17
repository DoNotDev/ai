// packages/features/ai/src/chatbot/react/__tests__/panelFrame.test.ts
// The panel's border toward the page is the theme's `--chat-panel-border` (owner 2026-12-07):
// the desktop panel's top and start edges take it, the viewport-side edges and the phone panel none.

import { describe, expect, it } from 'vitest';

import { chatScaleStyle } from '../chatScale';
import { logContentStyle, panelCompactStyle, panelDesktopStyle, panelInlineStyle } from '../panelFrame';

describe('panel frame border', () => {
  it('the desktop panel edges toward the page take --chat-panel-border', () => {
    expect(panelDesktopStyle.borderBlockStart).toBe('var(--chat-panel-border)');
    expect(panelDesktopStyle.borderInlineStart).toBe('var(--chat-panel-border)');
  });

  it('the viewport-side edges and the phone panel have no border', () => {
    expect(panelDesktopStyle.borderInlineEnd).toBe('none');
    expect(panelDesktopStyle.borderBlockEnd).toBe('none');
    expect(panelCompactStyle.border).toBe('none');
  });
});

// No layout shift when the welcome replaces the typing dots (owner rule 2026-12-10): the messages'
// box fills the log from its top and holds them at its end, so its own top never moves.
describe('transcript anchoring', () => {
  it('the messages box fills the log and bottom-aligns its messages, never pushed down by an auto margin', () => {
    expect(logContentStyle).toMatchObject({ flex: '1 0 auto', flexDirection: 'column', justifyContent: 'flex-end' });
    expect(logContentStyle).not.toHaveProperty('marginBlockStart');
  });
});

// The bot owns its look (owner 2026-12-13): the panel root re-declares the global tokens the
// framework components inside read from the literal `--chat-*` sizes, whatever the app's density.
describe('panel frame scale', () => {
  it('the panel roots declare the --chat-* scoping and the root type size', () => {
    for (const style of [panelDesktopStyle, panelCompactStyle, panelInlineStyle]) {
      expect(style['--font-size-base']).toBe('var(--chat-text)');
      expect(style['--font-size-sm']).toBe('var(--chat-text)');
      expect(style['--font-size-xs']).toBe('var(--chat-meta)');
      expect(style['--line-height']).toBe('var(--chat-line-height)');
      expect(style['--gap-sm']).toBe('var(--chat-gap)');
      expect(style['--gap-md']).toBe('var(--chat-edge)');
      expect(style['--touch-target']).toBe('var(--chat-control)');
      expect(style['--icon-md']).toBe('var(--chat-icon)');
      expect(style.fontSize).toBe('var(--chat-text)');
    }
  });

  it('every scoped value reads a --chat-* token, never an app token', () => {
    for (const value of Object.values(chatScaleStyle)) {
      expect(value).toMatch(/^var\(--chat-/);
    }
  });
});
