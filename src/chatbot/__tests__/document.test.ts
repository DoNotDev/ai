import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import type { ChatTenant, ChatTreeDocument } from '@donotdev/core';

import {
  chatTenantFromDocument,
  createEmptyChatTreeDocument,
  findDroppedPlaceholders,
  getRequiredPlaceholders,
  getTextPlaceholders,
  registerChatTreeMessages,
  validateChatTreeDocument,
} from '../document';

const tenant: ChatTenant = {
  id: 'shop',
  namespace: 'chatbot',
  config: { tone: 'warm' },
  tree: {
    version: 1,
    roots: [
      { when: { fact: 'signedIn', op: 'truthy' }, node: 'menu' },
      { node: 'hello' },
    ],
    nodes: {
      hello: {
        kind: 'message',
        text: { key: 'hello', params: { name: 'x' } },
        next: 'menu',
      },
      menu: {
        kind: 'menu',
        text: { key: 'menu.title' },
        choices: [
          { id: 'faq', label: { key: 'menu.faq' }, next: 'faq' },
          { id: 'bye', label: { key: 'menu.bye' }, next: 'hello' },
        ],
      },
      faq: { kind: 'message', text: { key: 'home:faq.answer' } },
    },
  },
};

const locales = {
  en: {
    hello: 'Hi {{name}}!',
    'menu.title': 'How can I help?',
    'menu.faq': 'FAQ',
    'menu.bye': 'Bye',
  },
  fr: {
    hello: 'Bonjour {{name}} !',
    'menu.title': 'Que puis-je faire ?',
    'menu.faq': 'FAQ',
    'menu.bye': 'Au revoir',
  },
};

/** In-memory fixture: a document (version 0) of a tenant and its flat texts per language. */
function createChatTreeDocument(
  fixtureTenant: ChatTenant,
  messages: Record<string, Record<string, string>>
): ChatTreeDocument {
  return {
    tenantId: fixtureTenant.id,
    namespace: fixtureTenant.namespace,
    version: 0,
    tree: fixtureTenant.tree,
    messages,
    ...(fixtureTenant.config ? { config: fixtureTenant.config } : {}),
  };
}

describe('tree documents', () => {
  it('an empty document is valid JSON-storable, has no node and no text', () => {
    const doc = createEmptyChatTreeDocument('shop');
    expect(doc).toEqual({
      tenantId: 'shop',
      namespace: 'shop',
      version: 0,
      tree: { version: 1, roots: [], nodes: {} },
      messages: {},
    });
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });

  it('a document built in memory round-trips through JSON to the same tenant', () => {
    const doc = createChatTreeDocument(tenant, locales);
    expect(doc.version).toBe(0);
    expect(doc.messages.en).toEqual({
      hello: 'Hi {{name}}!',
      'menu.title': 'How can I help?',
      'menu.faq': 'FAQ',
      'menu.bye': 'Bye',
    });
    expect(doc.messages.fr?.['menu.title']).toBe('Que puis-je faire ?');
    const stored = JSON.parse(JSON.stringify(doc)) as ChatTreeDocument;
    expect(stored).toEqual(doc);
    expect(chatTenantFromDocument(stored)).toEqual({
      ...tenant,
      treeVersion: 0,
    });
  });

  it('registers the texts as the tenant namespace bundle per language (flat dotted keys resolve)', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'fr',
      fallbackLng: 'en',
      resources: {},
      interpolation: { escapeValue: false },
    });
    const doc = createChatTreeDocument(tenant, locales);
    registerChatTreeMessages(doc, i18n);
    expect(i18n.t('chatbot:hello', { name: 'Léa' })).toBe('Bonjour Léa !');
    expect(i18n.t('chatbot:menu.title')).toBe('Que puis-je faire ?');
    expect(i18n.t('chatbot:menu.faq', { lng: 'en' })).toBe('FAQ');
    // A newer version wins over the registered one.
    registerChatTreeMessages(
      {
        ...doc,
        version: 2,
        messages: { fr: { ...doc.messages.fr, hello: 'Salut {{name}}' } },
      },
      i18n
    );
    expect(i18n.t('chatbot:hello', { name: 'Léa' })).toBe('Salut Léa');
  });

  it('reads placeholders, including formatted ones', () => {
    expect(
      getTextPlaceholders(
        'Hi {{name}}, {{ carriers, list(type: disjunction) }} {{name}}'
      )
    ).toEqual(['name', 'carriers']);
    expect(
      findDroppedPlaceholders('Hi {{name}} {{count}}', 'Hello {{count}}')
    ).toEqual(['name']);
    expect(findDroppedPlaceholders('Hi {{name}}', '{{name}}, hello')).toEqual(
      []
    );
  });

  it('requires the original placeholders, other languages when new, and the tree params', () => {
    const doc = createChatTreeDocument(tenant, locales);
    expect(getRequiredPlaceholders(doc, doc.tree, 'fr', 'hello')).toEqual([
      'name',
    ]);
    expect(getRequiredPlaceholders(doc, doc.tree, 'ko', 'hello')).toEqual([
      'name',
    ]);
    const noText = { ...doc, messages: {} };
    expect(getRequiredPlaceholders(noText, doc.tree, 'fr', 'hello')).toEqual([
      'name',
    ]);
    expect(getRequiredPlaceholders(doc, doc.tree, 'fr', 'menu.faq')).toEqual(
      []
    );
  });

  it('flags missing texts per language on their node, never quoted keys', () => {
    const doc = createChatTreeDocument(tenant, locales);
    expect(validateChatTreeDocument(doc)).toEqual([]);
    const missing = {
      ...doc,
      messages: {
        ...doc.messages,
        fr: { ...doc.messages.fr, 'menu.bye': ' ' },
      },
    };
    const issues = validateChatTreeDocument(missing);
    expect(issues).toEqual([
      expect.objectContaining({
        code: 'missingText',
        nodeId: 'menu',
        params: { key: 'menu.bye', language: 'fr' },
      }),
    ]);
    expect(validateChatTreeDocument({ ...doc, messages: {} })[0]?.code).toBe(
      'noLanguage'
    );
  });

  it('flags button titles longer than 40 characters (two lines), per language, on their node', () => {
    const doc = createChatTreeDocument(tenant, locales);
    const long = {
      ...doc,
      messages: {
        ...doc.messages,
        fr: { ...doc.messages.fr, 'menu.bye': 'Au revoir, merci pour votre visite et à très bientôt !' },
      },
    };
    expect(validateChatTreeDocument(long)).toEqual([
      expect.objectContaining({
        code: 'buttonTitle',
        nodeId: 'menu',
        params: expect.objectContaining({ key: 'menu.bye', language: 'fr', length: 54, max: 40 }),
      }),
    ]);
    const forty = {
      ...doc,
      messages: { ...doc.messages, fr: { ...doc.messages.fr, 'menu.bye': 'x'.repeat(40) } },
    };
    expect(validateChatTreeDocument(forty)).toEqual([]);
  });

  it('includes tree problems with their node, against the contract', () => {
    const doc = createChatTreeDocument(
      {
        ...tenant,
        tree: {
          ...tenant.tree,
          nodes: {
            ...tenant.tree.nodes,
            act: { kind: 'action', action: 'nope', next: 'gone' },
          },
        },
      },
      locales
    );
    const issues = validateChatTreeDocument(doc, { actions: [{ name: 'openCart' }] });
    expect(issues.map((issue) => [issue.code, issue.nodeId])).toEqual([
      ['missingTarget', 'act'],
      ['unregisteredAction', 'act'],
    ]);
  });

  it('flags a node id the app jumps to (contract nodes) that the tree lacks, publish-blocking', () => {
    const doc = createChatTreeDocument(tenant, locales);
    expect(validateChatTreeDocument(doc, { nodes: ['menu'] })).toEqual([]);
    expect(validateChatTreeDocument(doc, { nodes: ['menu', 'advise'] })).toEqual([
      expect.objectContaining({ code: 'missingNode', params: { node: 'advise' } }),
    ]);
  });

  it('flags placeholders that are neither live values nor the text own params, only with contract.params', () => {
    const doc = createChatTreeDocument(tenant, {
      en: {
        hello: 'Hi {{name}}, min {{minimum}}',
        'menu.title': 'Ship to {{countries, list}}',
        'menu.faq': 'FAQ',
        'menu.bye': 'Bye {{typo}}',
      },
    });
    expect(
      validateChatTreeDocument(doc).filter(
        (i) => i.code === 'unknownPlaceholder'
      )
    ).toEqual([]);
    const issues = validateChatTreeDocument(doc, {
      params: [{ name: 'minimum' }, { name: 'countries' }],
    });
    expect(issues).toEqual([
      expect.objectContaining({
        code: 'unknownPlaceholder',
        nodeId: 'menu',
        params: { key: 'menu.bye', language: 'en', name: 'typo' },
      }),
    ]);
  });
});
