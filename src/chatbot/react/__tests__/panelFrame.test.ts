// packages/features/ai/src/chatbot/react/__tests__/panelFrame.test.ts
// The panel's border toward the page is the theme's `--chat-panel-border` (owner 2026-12-07):
// the desktop panel's top and start edges take it, the viewport-side edges and the phone panel none.

import { describe, expect, it } from 'vitest';

import { panelCompactStyle, panelDesktopStyle } from '../panelFrame';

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
