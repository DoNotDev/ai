// @vitest-environment happy-dom
// packages/features/ai/src/chatbot/react/__tests__/ChatTextField.test.ts
// The typing dots stay where the placeholder panel drew them when the window takes over (owner
// rule 2026-12-10): the window's empty field keeps the height CSS gives one line (FIELD_HEIGHT, the
// placeholder's field), never a measured height rounded to a whole pixel. A browser measures the
// boxes (the shop's e2e `chat-welcome.spec.ts`); here, the rule that keeps them equal.

import { describe, expect, it } from 'vitest';

import { fitHeight } from '../ChatTextField';
import { FIELD_HEIGHT, fieldLineStyle } from '../panelFrame';

/** A textarea whose layout reports these sizes (happy-dom lays nothing out). */
function laidOut(sizes: { scrollHeight: number; clientHeight: number; offsetHeight: number }) {
  const field = document.createElement('textarea');
  for (const [name, value] of Object.entries(sizes))
    Object.defineProperty(field, name, { value, configurable: true });
  return field;
}

describe('fitHeight', () => {
  it('text that fits one line keeps the height CSS gives it, to the fraction of a pixel', () => {
    for (const scrollHeight of [38, 39]) {
      // 39: a 37.6px box whose sizes round apart, still one line
      const field = laidOut({ scrollHeight, clientHeight: 38, offsetHeight: 38 });
      fitHeight(field);
      expect(field.style.height).toBe('auto');
      expect(field.style.overflowY).toBe('hidden');
    }
  });

  it('taller text takes its measured height', () => {
    const field = laidOut({ scrollHeight: 60, clientHeight: 38, offsetHeight: 38 });
    fitHeight(field);
    expect(field.style.height).toBe('60px');
  });
});

describe('the empty field height (SSOT of the placeholder and the window)', () => {
  it('is one line of the field\'s own line style, at least a control', () => {
    expect(fieldLineStyle).toEqual({
      fontSize: 'var(--font-size-input)',
      lineHeight: 'var(--line-height)',
      paddingBlock: 'var(--gap-sm)',
    });
    expect(FIELD_HEIGHT).toBe(
      'max(var(--chat-control), calc(var(--line-height) * var(--font-size-input) + 2 * var(--gap-sm)))'
    );
  });
});
