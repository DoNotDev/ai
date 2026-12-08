// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatChoices } from '../ChatChoices';

afterEach(cleanup);

describe('ChatChoices folded menu (W4)', () => {
  it('« Change answer » is disabled while the bot answers (every reply would be disabled)', () => {
    const replies = [
      { id: 'yes', label: 'yes', picked: true },
      { id: 'no', label: 'no' },
    ];
    const link = () =>
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'chatbot.changeAnswer');
    const view = render(<ChatChoices replies={replies} title="q" onPick={vi.fn()} disabled />);
    expect(link()?.disabled).toBe(true);
    view.rerender(<ChatChoices replies={replies} title="q" onPick={vi.fn()} />);
    expect(link()?.disabled).toBe(false);
  });
});
