// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigContext } from '@donotdev/core';
import type {
  AppConfig,
  ChatHostContract,
  ChatTreeDocument,
} from '@donotdev/core';

// The stored draft of the bot (null: nothing stored, the editor opens an empty tree).
const stored = vi.hoisted(() => ({ draft: null as ChatTreeDocument | null }));
vi.mock('../storage', () => ({
  loadPublishedChatDocument: async () => null,
  loadChatDraft: async () => stored.draft,
  saveChatDraft: async () => {},
  publishChatDocument: async (document: ChatTreeDocument) => ({ ...document, version: 1 }),
}));

import { ChatTreeEditor } from '../editor/ChatTreeEditor';
import { useChatTreeEditorStore } from '../editor/store';

// Editor smoke test (real component and React Flow, happy-dom). UI strings render as their keys.
const fixture: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 0,
  tree: {
    version: 1,
    roots: [{ node: 'menu' }],
    nodes: {
      menu: {
        kind: 'menu',
        text: { key: 'menu.title' },
        choices: [
          {
            id: 'orders',
            label: { key: 'menu.orders' },
            when: { fact: 'signedIn', op: 'truthy' },
            next: 'hello',
          },
          { id: 'lost', label: { key: 'menu.lost' }, next: 'nowhere' },
        ],
      },
      hello: { kind: 'message', text: { key: 'hello' }, awaitsTyping: true },
    },
  },
  messages: {
    en: {
      'menu.title': 'How can I help?',
      'menu.orders': 'My orders',
      'menu.lost': 'Lost',
      hello: 'Hi',
    },
  },
};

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
        constructor(transform?: string) {
          const scale = transform?.match(/scale\(([0-9.]+)\)/)?.[1];
          this.m22 = scale ? Number(scale) : 1;
        }
      }
    );
  }
});

beforeEach(() => {
  stored.draft = fixture;
});

afterEach(() => {
  cleanup();
  useChatTreeEditorStore.setState({
    base: null,
    draft: null,
    selectedNodeId: null,
    error: null,
  });
});

const contract: ChatHostContract = { facts: [], params: [], actions: [], lookups: [], cards: [] };

/** The app config naming the bot and its contract (what the editor reads). */
function withBot(children: ReactNode, botContract: ChatHostContract = contract) {
  const config: AppConfig = { ai: { chatbot: { bot: 'shop', contract: botContract } } };
  return <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>;
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe('ChatTreeEditor', () => {
  it('draws every step with its text, its buttons and who sees them, and problems on the step', async () => {
    render(withBot(<ChatTreeEditor languages={['en']} />));
    await settle();
    expect(screen.getByText('How can I help?')).toBeTruthy();
    expect(screen.getByText('My orders')).toBeTruthy();
    expect(screen.getAllByText('Hi').length).toBeGreaterThan(0);
    // Conditions and problems go through t() (keys here).
    expect(
      screen.getAllByText('chatbotEditor.condition.truthy').length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText('chatbotEditor.issue.missingTarget').length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText('chatbotEditor.awaitsTyping').length
    ).toBeGreaterThan(0);
    // Publish is blocked while the draft has a problem.
    const publish = screen.getByRole('button', {
      name: /chatbotEditor\.publish$/,
    });
    expect(publish.hasAttribute('disabled')).toBe(true);
  });

  it('opens the edit panel of a selected step', async () => {
    render(withBot(<ChatTreeEditor languages={['en']} />));
    await settle();
    act(() => useChatTreeEditorStore.getState().select('hello'));
    expect(screen.getByText('chatbotEditor.node.texts')).toBeTruthy();
    expect((screen.getByDisplayValue('Hi') as HTMLTextAreaElement).lang).toBe(
      'en'
    );
  });

  it('shows conditional lines in plain words, offers live values and flags unknown ones', async () => {
    const withLine: ChatTreeDocument = {
      ...fixture,
      tree: {
        ...fixture.tree,
        nodes: {
          ...fixture.tree.nodes,
          hello: {
            kind: 'message',
            text: [
              { key: 'hello' },
              { key: 'pro', when: { fact: 'signedIn', op: 'truthy' } },
            ],
          },
        },
      },
      messages: {
        en: { ...fixture.messages.en, pro: 'Min {{minimum}} {{typo}}' },
      },
    };
    stored.draft = withLine;
    render(
      withBot(<ChatTreeEditor languages={['en']} />, {
        ...contract,
        params: [{ name: 'minimum', label: 'Minimum order' }],
      })
    );
    await settle();
    expect(screen.getAllByText('chatbotEditor.shownTo').length).toBeGreaterThan(
      0
    );
    expect(
      screen.getAllByText('chatbotEditor.issue.unknownPlaceholder').length
    ).toBeGreaterThan(0);
    act(() => useChatTreeEditorStore.getState().select('hello'));
    expect(screen.getAllByText('chatbotEditor.lineAudience')).toHaveLength(2);
    const insert = screen.getAllByRole('button', {
      name: 'chatbotEditor.insertValue',
    })[0];
    const field = screen.getByDisplayValue('Hi') as HTMLTextAreaElement;
    field.setSelectionRange(2, 2);
    act(() => insert?.click());
    expect(useChatTreeEditorStore.getState().draft?.messages.en?.hello).toBe(
      'Hi{{minimum}}'
    );
  });

  it('opens an empty tree when nothing is stored (the database is the only source)', async () => {
    stored.draft = null;
    render(withBot(<ChatTreeEditor languages={['en']} />));
    await settle();
    const { draft, base, error } = useChatTreeEditorStore.getState();
    expect(error).toBeNull();
    expect(base).toBeNull();
    expect(draft?.tenantId).toBe('shop');
    expect(draft?.version).toBe(0);
    expect(draft?.tree.roots).toEqual([]);
    expect(draft?.tree.nodes).toEqual({});
    const publish = screen.getByRole('button', {
      name: /chatbotEditor\.publish$/,
    });
    expect(publish.hasAttribute('disabled')).toBe(true);
  });

  it('says so without appConfig.ai.chatbot', async () => {
    const config: AppConfig = {};
    render(
      <AppConfigContext.Provider value={config}>
        <ChatTreeEditor />
      </AppConfigContext.Provider>
    );
    await settle();
    expect(screen.getByText('chatbotAdmin.notConfigured.title')).toBeTruthy();
  });
});
