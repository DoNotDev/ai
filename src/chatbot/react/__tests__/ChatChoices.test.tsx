// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatChoices } from '../ChatChoices';

afterEach(cleanup);

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];

describe('ChatChoices (owner 2026-12-09: the visitor\'s answers, on their side)', () => {
  it('every reply is its own button in a column at the end side; all disabled while the bot answers', () => {
    const replies = [
      { id: 'a', label: 'a' },
      { id: 'b', label: 'b' },
      { id: 'c', label: 'c' },
      { id: 'd', label: 'd', disabled: true },
    ];
    const onPick = vi.fn();
    const view = render(<ChatChoices replies={replies} title="q" onPick={onPick} compact={false} />);
    const toolbar = document.querySelector<HTMLElement>('[role=toolbar]')!;
    expect(toolbar.getAttribute('aria-label')).toBe('q');
    expect(toolbar.style.alignItems).toBe('flex-end');
    expect(buttons().map((b) => b.textContent)).toEqual(['a', 'b', 'c', 'd']);
    expect(buttons().map((b) => b.disabled)).toEqual([false, false, false, true]);
    fireEvent.click(buttons()[1]!);
    expect(onPick).toHaveBeenCalledWith('b');
    view.rerender(<ChatChoices replies={replies} title="q" onPick={onPick} compact={false} disabled />);
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });

  it('brought back by the pencil: the pick is marked (for screen readers too) and takes the focus', () => {
    render(
      <ChatChoices
        replies={[
          { id: 'yes', label: 'yes' },
          { id: 'no', label: 'no', picked: true },
        ]}
        title="q"
        onPick={vi.fn()}
        compact
      />
    );
    expect(buttons().map((b) => b.textContent)).toEqual(['yes', 'nochatbot.picked']);
    expect(document.activeElement).toBe(buttons()[1]);
  });
});
