// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatChoices } from '../ChatChoices';

afterEach(cleanup);

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];

describe('ChatChoices (owner 2026-12-09: the visitor\'s answers, on their side)', () => {
  it('every reply is its own button, side by side and wrapping, each growing to fill its row; all disabled while the bot answers', () => {
    const replies = [
      { id: 'a', label: 'a' },
      { id: 'b', label: 'b' },
      { id: 'c', label: 'c' },
      { id: 'd', label: 'd', disabled: true },
    ];
    const onPick = vi.fn();
    const view = render(<ChatChoices replies={replies} title="q" onPick={onPick} />);
    const toolbar = document.querySelector<HTMLElement>('[role=toolbar]')!;
    expect(toolbar.getAttribute('aria-label')).toBe('q');
    const row = buttons()[0]!.parentElement!;
    expect(row.style.flexDirection).toBe('row');
    expect(row.style.flexWrap).toBe('wrap');
    expect(row.style.justifyContent).toBe('');
    expect(buttons()[0]!.style.flexGrow).toBe('1');
    expect(buttons().map((b) => b.textContent)).toEqual(['a', 'b', 'c', 'd']);
    expect(buttons().map((b) => b.disabled)).toEqual([false, false, false, true]);
    fireEvent.click(buttons()[1]!);
    expect(onPick).toHaveBeenCalledWith('b');
    view.rerender(<ChatChoices replies={replies} title="q" onPick={onPick} disabled />);
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });

  it('a step\'s actions are one row under its answers: the one that goes on filled, [Cancel] bare text', () => {
    const onPick = vi.fn();
    render(
      <ChatChoices
        replies={[{ id: 'a', label: 'a' }]}
        actions={[
          { id: 'confirm', label: 'confirm', look: 'primary' },
          { id: 'cancel', label: 'cancel', look: 'quiet' },
        ]}
        leading={<span>camera</span>}
        title="q"
        onPick={onPick}
      />
    );
    expect(document.querySelectorAll('[role=toolbar]')).toHaveLength(1);
    const [answer, confirm, cancel] = buttons();
    expect(confirm!.parentElement!.textContent).toBe('cameraconfirmcancel');
    expect(answer!.parentElement).not.toBe(confirm!.parentElement);
    expect(confirm!.style.background).toBe('var(--chat-reply)');
    expect(cancel!.style.background).toBe('transparent');
    expect(cancel!.style.flexGrow).toBe('0');
    fireEvent.click(confirm!);
    expect(onPick).toHaveBeenCalledWith('confirm');
  });

  it('brought back by the pencil: the pick is marked (for screen readers too) and takes the focus', () => {
    render(
      <ChatChoices
        replies={[
          { id: 'yes', label: 'yes' },
          { id: 'no', label: 'no', picked: true },
        ]}
        title="q"
        focusPicked
        onPick={vi.fn()}
      />
    );
    expect(buttons().map((b) => b.textContent)).toEqual(['yes', 'nochatbot.picked']);
    expect(document.activeElement).toBe(buttons()[1]);
  });
});
