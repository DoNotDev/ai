// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfigContext } from '@donotdev/core';
import type {
  AppConfig,
  ChatHostContract,
  ChatTreeDocument,
} from '@donotdev/core';

// Nothing stored: the workshop starts from an empty bot.
vi.mock('../storage', () => ({
  loadPublishedChatDocument: async () => null,
  loadChatDraft: async () => null,
  saveChatDraft: async () => {},
  publishChatDocument: async (document: ChatTreeDocument) => ({
    ...document,
    version: 1,
  }),
}));

import { ChatTreeEditor } from '../editor/ChatTreeEditor';
import { useChatTreeEditorStore } from '../editor/store';
import type { ChatTreeDocumentSource } from '../editor/store';
import { CHAT_WORKSHOP_TITLE_DELAY } from '../editor/ChatTreeWorkshop';
import { getChatWorkshopTree } from '../editor/workshop';

// Workshop mode end to end (real component and React Flow, happy-dom). UI strings render as keys.
class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  if (!('DOMMatrixReadOnly' in globalThis)) {
    vi.stubGlobal(
      'DOMMatrixReadOnly',
      class {
        m22 = 1;
      }
    );
  }
});

afterEach(() => {
  cleanup();
  useChatTreeEditorStore.setState({
    base: null,
    draft: null,
    selectedNodeId: null,
    error: null,
    past: [],
    future: [],
  });
});

const contract: ChatHostContract = {
  facts: [],
  params: [],
  actions: [{ name: 'contact' }],
  lookups: [{ name: 'answer' }],
  cards: [],
};

function withBot(children: ReactNode) {
  const config: AppConfig = { ai: { chatbot: { bot: 'acme', contract } } };
  return (
    <AppConfigContext.Provider value={config}>
      {children}
    </AppConfigContext.Provider>
  );
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const draft = () => {
  const value = useChatTreeEditorStore.getState().draft;
  if (!value) throw new Error('no draft');
  return value;
};
const cards = () => getChatWorkshopTree(draft().tree);
const canvas = () =>
  screen.getByRole('group', { name: 'chatbotEditor.workshop.canvasLabel' });
// The title field by role: only a visible one counts. React Flow never measures in happy-dom, so
// this also checks that a new card is drawn (and focusable) before any measuring.
const field = () => screen.getByRole('textbox') as HTMLTextAreaElement;
/** The keys typed right after Enter / Tab land in the new card: its field has the focus at once. */
const expectTypingOn = (cardId: string) => {
  const active = document.activeElement;
  expect(active).toBe(field());
  expect(cards().cards[cardId]).toBeDefined();
};
const press = (
  target: Element,
  key: string,
  extra: Record<string, unknown> = {}
) =>
  act(() => {
    fireEvent.keyDown(target, { key, ...extra });
  });

describe('ChatTreeEditor workshop mode', () => {
  it('is off by default: the regular canvas, no workshop legend', async () => {
    render(withBot(<ChatTreeEditor languages={['en']} />));
    await settle();
    expect(screen.queryByRole('group', { name: 'chatbotEditor.workshop.legend' })).toBeNull();
    expect(draft().tree.welcome).toEqual({});
  });

  it('types the tree with Enter / Tab, digits stay text while typing, 1-4 set kinds once selected', async () => {
    render(
      withBot(
        <ChatTreeEditor languages={['en']} workshop={{ business: 'Acme' }} />
      )
    );
    await settle();
    // The root card: the greeting (key here: UI strings are keys in tests).
    expect(draft().tree.welcome).toEqual({ public: 'start' });
    expect(draft().messages.en?.['start.text']).toBe(
      'chatbotEditor.workshop.greeting'
    );
    expect(screen.getByRole('group', { name: 'chatbotEditor.workshop.legend' })).toBeTruthy();

    // The workshop's own start is no edit: nothing unsaved, nothing to undo, no alarm.
    expect(useChatTreeEditorStore.getState().dirty).toBe(false);
    expect(useChatTreeEditorStore.getState().past).toHaveLength(0);
    expect(screen.getByText(/chatbotEditor\.workshop\.saved/)).toBeTruthy();
    expect(screen.queryByText(/chatbotEditor\.publishBlocked/)).toBeNull();

    // Enter on the root card adds its first child, typed on at once.
    press(canvas(), 'Enter');
    expect(cards().cards.start?.children).toEqual(['card-1']);
    expectTypingOn('card-1');
    const first = field();
    // Digits typed on a card stay text.
    press(first, '2');
    expect(draft().tree.nodes['card-1']?.kind).toBe('menu');
    fireEvent.change(first, { target: { value: 'Orders 24/7' } });
    // Enter: stores the title, adds a sibling.
    press(first, 'Enter');
    expect(draft().messages.en?.['card-1.label']).toBe('Orders 24/7');
    expect(cards().cards.start?.children).toEqual(['card-1', 'card-2']);
    expectTypingOn('card-2');
    fireEvent.change(field(), { target: { value: 'Opening hours' } });
    // Tab: a child of the card being typed on.
    press(field(), 'Tab');
    expect(cards().cards['card-2']?.children).toEqual(['card-3']);
    expectTypingOn('card-3');
    fireEvent.change(field(), { target: { value: 'Weekdays' } });
    // Esc stops typing; the card stays selected and takes the kind hotkeys.
    press(field(), 'Escape');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(draft().messages.en?.['card-3.label']).toBe('Weekdays');
    press(canvas(), '2');
    expect(draft().tree.nodes['card-3']).toEqual({
      kind: 'message',
      text: { key: 'card-3.text' },
    });
    press(canvas(), '3');
    expect(draft().tree.nodes['card-3']).toMatchObject({
      kind: 'resolve',
      resolver: 'answer',
      onError: 'start',
    });

    // Undo / redo.
    press(canvas(), 'z', { ctrlKey: true });
    expect(draft().tree.nodes['card-3']?.kind).toBe('message');
    press(canvas(), 'z', { ctrlKey: true, shiftKey: true });
    expect(draft().tree.nodes['card-3']?.kind).toBe('resolve');

    // Delete removes the selected card; the previous sibling or the parent is selected.
    press(canvas(), 'Delete');
    expect(draft().tree.nodes['card-3']).toBeUndefined();
    expect(cards().cards['card-2']?.children).toEqual([]);
  });

  it('puts language, state, save and publish on the one workshop bar, writing to the host source', async () => {
    const saved: ChatTreeDocument[] = [];
    const source: ChatTreeDocumentSource = {
      load: async () => ({ draft: null, published: null }),
      saveDraft: async (document) => {
        saved.push(document);
      },
      publish: async (document) => ({ ...document, version: 1 }),
    };
    render(
      withBot(
        <ChatTreeEditor
          languages={['en', 'fr']}
          workshop={{ business: 'Acme' }}
          source={source}
        />
      )
    );
    await settle();
    // No regular toolbar: no step selector, one language field (on the bar).
    expect(screen.queryByText('chatbotEditor.selectNode')).toBeNull();
    expect(
      screen.getByRole('group', { name: 'chatbotEditor.language' })
    ).toBeTruthy();
    expect(screen.getByText(/chatbotEditor\.unpublished · /)).toBeTruthy();
    const save = screen.getByRole('button', { name: 'chatbotEditor.save' });
    expect(
      screen.getByRole('button', { name: /chatbotEditor\.publish$/ })
    ).toBeTruthy();
    // Nothing to save before the first edit; then Save writes to the host source.
    expect(save.hasAttribute('disabled')).toBe(true);
    press(canvas(), 'Enter');
    fireEvent.change(field(), { target: { value: 'Orders' } });
    press(field(), 'Escape');
    expect(screen.getByText(/chatbotEditor\.unsaved/)).toBeTruthy();
    await act(async () => {
      save.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.tree.welcome).toEqual({ public: 'start' });
    expect(saved[0]?.messages.en?.['card-1.label']).toBe('Orders');
  });

  it('stores a title as it is typed (onChange carries it), one undo step per typing session', async () => {
    const changes: ChatTreeDocument[] = [];
    render(
      withBot(
        <ChatTreeEditor
          languages={['en']}
          workshop={{ business: 'Acme' }}
          onChange={(next) => changes.push(next)}
        />
      )
    );
    await settle();
    press(canvas(), 'Enter');
    const steps = useChatTreeEditorStore.getState().past.length;
    const wait = (ms: number) =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      });
    fireEvent.change(field(), { target: { value: 'Ord' } });
    // Not on every keystroke: only once typing pauses.
    expect(draft().messages.en?.['card-1.label']).toBeUndefined();
    await wait(CHAT_WORKSHOP_TITLE_DELAY + 50);
    expect(draft().messages.en?.['card-1.label']).toBe('Ord');
    expect(changes.at(-1)?.messages.en?.['card-1.label']).toBe('Ord');
    fireEvent.change(field(), { target: { value: 'Orders' } });
    await wait(CHAT_WORKSHOP_TITLE_DELAY + 50);
    expect(draft().messages.en?.['card-1.label']).toBe('Orders');
    // Still typing on the card: the field stays open, one undo step for the whole session.
    expect(field()).toBeTruthy();
    fireEvent.change(field(), { target: { value: 'Orders 2' } });
    press(field(), 'Escape');
    expect(draft().messages.en?.['card-1.label']).toBe('Orders 2');
    expect(useChatTreeEditorStore.getState().past).toHaveLength(steps + 1);
    press(canvas(), 'z', { ctrlKey: true });
    expect(draft().messages.en?.['card-1.label']).toBeUndefined();
    expect(draft().tree.nodes['card-1']).toBeDefined();
  });

  it('GoTo (key 1) opens a search over the cards and links the selected card', async () => {
    render(
      withBot(
        <ChatTreeEditor languages={['en']} workshop={{ business: 'Acme' }} />
      )
    );
    await settle();
    press(canvas(), 'Enter');
    fireEvent.change(field(), { target: { value: 'Orders' } });
    press(field(), 'Enter');
    fireEvent.change(field(), { target: { value: 'Back to start' } });
    press(field(), 'Escape');
    press(canvas(), '1');
    const search = screen.getByRole('combobox');
    act(() => {
      fireEvent.change(search, { target: { value: 'greet' } });
    });
    press(search, 'Enter');
    const root = draft().tree.nodes.start;
    expect(root?.kind === 'menu' && root.choices[1]?.next).toBe('start');
    expect(draft().tree.nodes['card-2']).toBeUndefined();
    const goto = cards().cards['start>choice:card-2'];
    expect(goto).toMatchObject({ kind: 'goto', target: 'start' });
  });
});
