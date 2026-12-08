import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ChatHostContract,
  ChatMenuNode,
  ChatTreeDocument,
} from '@donotdev/core';

// The bot's storage (CRUD calls) in memory: rows by status, versions decided by storage.
const mem = vi.hoisted(() => ({
  rows: {} as { published?: ChatTreeDocument; draft?: ChatTreeDocument },
}));
vi.mock('../storage', () => ({
  loadPublishedChatDocument: vi.fn(async () => mem.rows.published ?? null),
  loadChatDraft: vi.fn(async () => mem.rows.draft ?? null),
  saveChatDraft: vi.fn(async (document: ChatTreeDocument) => {
    mem.rows.draft = document;
  }),
  publishChatDocument: vi.fn(async (document: ChatTreeDocument) => {
    const published = {
      ...document,
      version: (mem.rows.published?.version ?? 0) + 1,
    };
    mem.rows.published = published;
    return published;
  }),
}));

import { createEmptyChatTreeDocument } from '../document';
import { addChatNode, removeChatNode, setChatText } from '../editor/edits';
import { useChatTreeEditorStore } from '../editor/store';
import type { ChatTreeDocumentSource } from '../editor/store';
import * as storage from '../storage';

const fixture: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 0,
  tree: {
    version: 1,
    welcome: { public: 'menu' },
    nodes: {
      menu: {
        kind: 'menu',
        text: { key: 'menu.title' },
        choices: [{ id: 'a', label: { key: 'menu.a' }, next: 'hello' }],
      },
      hello: { kind: 'message', text: { key: 'hello', params: { name: 'x' } }, next: 'menu' },
    },
  },
  messages: {
    en: { 'menu.title': 'Menu', 'menu.a': 'A', hello: 'Hi {{name}}' },
  },
};

const contract: ChatHostContract = { facts: [], params: [], actions: [], lookups: [], cards: [] };

beforeEach(() => {
  mem.rows = {};
  vi.clearAllMocks();
});

const state = () => useChatTreeEditorStore.getState();
const menu = () => state().draft?.tree.nodes.menu as ChatMenuNode;

afterEach(() => {
  state().open(null, fixture);
  useChatTreeEditorStore.setState({ base: null, draft: null, language: '' });
  vi.restoreAllMocks();
});

describe('chat tree editor store', () => {
  it('loads the draft, else the published version, else an empty document', async () => {
    await state().load('shop');
    expect(state().draft).toEqual(createEmptyChatTreeDocument('shop'));
    expect(state().base).toBeNull();
    expect(state().error).toBeNull();

    const published = { ...fixture, version: 4 };
    const draft = {
      ...fixture,
      version: 4,
      messages: { en: { ...fixture.messages.en, 'menu.a': 'A!' } },
    };
    mem.rows = { published, draft };
    await state().load('shop');
    expect(storage.loadChatDraft).toHaveBeenCalledWith('shop');
    expect(state().base).toBe(published);
    expect(state().draft).toBe(draft);
    expect(state().dirty).toBe(false);
  });

  it('flags a failed load (storage throws)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(storage.loadChatDraft).mockRejectedValueOnce(new Error('down'));
    await state().load('shop');
    expect(state().error).toBe('load');
    expect(state().draft).toBeNull();
  });

  it('applies edits to the draft and marks it dirty', () => {
    state().open(fixture, fixture);
    expect(state().addNode('bye', 'message')).toBe(true);
    const choiceId = state().addChoice('menu');
    expect(choiceId).toBe('choice-2');
    expect(state().setChoice('menu', 'choice-2', { next: 'bye' })).toBe(true);
    expect(state().moveChoice('menu', 'choice-2', -1)).toBe(true);
    expect(menu().choices.map((c) => [c.id, c.next])).toEqual([
      ['choice-2', 'bye'],
      ['a', 'hello'],
    ]);
    expect(state().removeChoice('menu', 'a')).toBe(true);
    expect(menu().choices).toHaveLength(1);
    expect(state().dirty).toBe(true);
    expect(fixture.tree.nodes.bye).toBeUndefined();
  });

  it('undoes and redoes edits one at a time (a compound edit is one step); a new edit clears redo', () => {
    state().open(fixture, fixture);
    expect(state().undo()).toBe(false);
    expect(
      state().edit(
        (draft) =>
          setChatText(
            addChatNode(draft, 'bye', 'message'),
            null,
            'en',
            'bye.text',
            'Bye'
          ).document
      )
    ).toBe(true);
    const added = state().draft;
    expect(added?.tree.nodes.bye).toBeDefined();
    expect(added?.messages.en?.['bye.text']).toBe('Bye');
    expect(state().setText('en', 'bye.text', 'Bye!')).toEqual([]);
    expect(state().past).toHaveLength(2);

    expect(state().undo()).toBe(true);
    expect(state().draft).toBe(added);
    expect(state().undo()).toBe(true);
    expect(state().draft).toBe(fixture);
    expect(state().redo()).toBe(true);
    expect(state().draft).toBe(added);
    expect(state().future).toHaveLength(1);

    state().addNode('later', 'message');
    expect(state().future).toHaveLength(0);
    expect(state().redo()).toBe(false);
  });

  it('keeps the text edits of one group as one undo step (a title typed live)', () => {
    state().open(fixture, fixture);
    state().setText('en', 'menu.a', 'O', 'title:a:1');
    state().setText('en', 'menu.a', 'Ord', 'title:a:1');
    state().setText('en', 'menu.a', 'Orders', 'title:a:1');
    expect(state().past).toHaveLength(1);
    // Another group, or any other edit, starts a new step.
    state().setText('en', 'menu.title', 'Hi', 'title:menu:2');
    expect(state().past).toHaveLength(2);
    state().addNode('later', 'message');
    state().setText('en', 'menu.title', 'Hello', 'title:menu:2');
    expect(state().past).toHaveLength(4);
    state().undo();
    state().undo();
    state().undo();
    expect(state().draft?.messages.en?.['menu.a']).toBe('Orders');
    expect(state().draft?.messages.en?.['menu.title']).toBe('Menu');
    state().undo();
    expect(state().draft).toBe(fixture);
    // After an undo the same group no longer continues: a new step.
    state().setText('en', 'menu.a', 'B', 'title:a:1');
    expect(state().past).toHaveLength(1);
  });

  it('refuses an edit that throws: draft unchanged, nothing to undo, error flagged', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state().open(fixture, fixture);
    expect(state().edit((draft) => removeChatNode(draft, 'hello'))).toBe(false);
    expect(state().draft).toBe(fixture);
    expect(state().past).toHaveLength(0);
    expect(state().error).toBe('edit');
  });

  it('refuses a text that drops a placeholder and reports it', () => {
    state().open(fixture, fixture);
    expect(state().setText('en', 'hello', 'Hello')).toEqual(['name']);
    expect(state().draft?.messages.en?.hello).toBe('Hi {{name}}');
    expect(state().dirty).toBe(false);
    expect(state().setText('en', 'hello', 'Hello {{name}}')).toEqual([]);
    expect(state().draft?.messages.en?.hello).toBe('Hello {{name}}');
  });

  it('removes a referenced node only with its references cleared, and drops the selection', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state().open(fixture, fixture);
    state().select('hello');
    expect(state().removeNode('hello')).toBe(false);
    expect(state().error).toBe('edit');
    expect(state().removeNode('hello', true)).toBe(true);
    expect(state().draft?.tree.nodes.hello).toBeUndefined();
    expect(menu().choices).toEqual([]);
    expect(state().selectedNodeId).toBeNull();
  });

  it('saves the draft through the bot storage, with the contract written in', async () => {
    state().open(fixture, fixture);
    state().setText('en', 'menu.a', 'Orders');
    expect(await state().saveDraft(contract)).toBe(true);
    expect(mem.rows.draft?.messages.en?.['menu.a']).toBe('Orders');
    expect(mem.rows.draft?.contract).toEqual(contract);
    expect(state().dirty).toBe(false);
  });

  it('loads, saves and publishes through a host source instead of the bot rows', async () => {
    const rows: { draft?: ChatTreeDocument; published?: ChatTreeDocument } = {
      draft: { ...fixture, tenantId: 'client-7' },
    };
    const source: ChatTreeDocumentSource = {
      load: vi.fn(async () => ({
        draft: rows.draft ?? null,
        published: rows.published ?? null,
      })),
      saveDraft: vi.fn(async (document: ChatTreeDocument) => {
        rows.draft = document;
      }),
      publish: vi.fn(async (document: ChatTreeDocument) => {
        rows.published = { ...document, version: 9 };
        return rows.published;
      }),
    };
    await state().load('shop', source);
    expect(state().draft).toBe(rows.draft);
    expect(state().source).toBe(source);
    state().setText('en', 'menu.a', 'Orders');
    expect(await state().saveDraft(contract)).toBe(true);
    expect(rows.draft?.messages.en?.['menu.a']).toBe('Orders');
    expect(await state().publish(contract)).toEqual(rows.published);
    expect(state().base?.version).toBe(9);
    expect(storage.loadChatDraft).not.toHaveBeenCalled();
    expect(storage.saveChatDraft).not.toHaveBeenCalled();
    expect(storage.publishChatDocument).not.toHaveBeenCalled();
  });

  it('blocks publishing while the draft has problems', async () => {
    state().open(fixture, fixture);
    state().addNode('p1', 'prompt'); // no target, no texts
    expect(await state().publish(contract)).toBeNull();
    expect(state().error).toBe('invalid');
    expect(storage.publishChatDocument).not.toHaveBeenCalled();
    expect(storage.saveChatDraft).not.toHaveBeenCalled();
  });

  it('publishes a valid draft as the next version: it becomes base and draft', async () => {
    mem.rows = { published: { ...fixture, version: 2 } };
    state().open(mem.rows.published ?? null, mem.rows.published ?? fixture);
    state().setText('en', 'menu.title', 'How can I help?');
    const published = await state().publish(contract);
    expect(published?.version).toBe(3);
    expect(vi.mocked(storage.publishChatDocument).mock.calls[0]?.[0].contract).toEqual(
      contract
    );
    expect(published?.contract).toEqual(contract);
    expect(storage.saveChatDraft).toHaveBeenCalledTimes(1);
    expect(state().base).toBe(published);
    expect(state().draft).toBe(published);
    expect(state().dirty).toBe(false);
    expect(mem.rows.published?.messages.en?.['menu.title']).toBe('How can I help?');
  });

  it('keeps the draft on a storage failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(storage.publishChatDocument).mockRejectedValueOnce(new Error('network'));
    state().open(fixture, fixture);
    state().setText('en', 'menu.a', 'B');
    expect(await state().publish(contract)).toBeNull();
    expect(state().error).toBe('publish');
    expect(state().draft?.messages.en?.['menu.a']).toBe('B');
    expect(state().status).toBe('idle');
  });
});
