import { describe, expect, it } from 'vitest';
import type { ChatMenuNode, ChatTreeDocument } from '@donotdev/core';

import {
  addChatChoice,
  addChatNode,
  addChatRoot,
  findNodeReferences,
  moveChatChoice,
  moveChatRoot,
  removeChatChoice,
  removeChatNode,
  removeChatRoot,
  removeUnreferencedChatTexts,
  setChatChoice,
  setChatRootCondition,
  setChatNode,
  setChatText,
  setChatTextCondition,
} from '../editor/edits';
import { validateChatTreeDocument } from '../document';

const t = (key: string) => ({ key });

const doc: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 1,
  tree: {
    version: 1,
    roots: [{ node: 'menu' }],
    nodes: {
      menu: {
        kind: 'menu',
        text: t('menu.title'),
        choices: [
          { id: 'a', label: t('menu.a'), next: 'info' },
          { id: 'b', label: t('menu.b'), next: 'lookup' },
        ],
      },
      info: {
        kind: 'message',
        text: { key: 'info', params: { name: 'x' } },
        next: 'menu',
      },
      lookup: {
        kind: 'resolve',
        resolver: 'r',
        level: 'L2',
        next: 'info',
        onError: 'info',
      },
    },
    intents: [{ id: 'i', intent: t('intent'), next: 'info' }],
    freeText: {
      when: { fact: 'signedIn', op: 'truthy' },
      maxLength: 100,
      fallback: 'info',
    },
  },
  messages: {
    en: {
      'menu.title': 'Menu',
      'menu.a': 'A',
      'menu.b': 'B',
      info: 'Hi {{name}}',
      intent: 'info',
    },
  },
};

const menu = (d: ChatTreeDocument) => d.tree.nodes.menu as ChatMenuNode;

describe('chat tree edits', () => {
  it('sets a text when it keeps the placeholders, refuses it otherwise', () => {
    const ok = setChatText(doc, doc, 'en', 'info', 'Hello {{name}}!');
    expect(ok.dropped).toEqual([]);
    expect(ok.document.messages.en?.info).toBe('Hello {{name}}!');
    expect(doc.messages.en?.info).toBe('Hi {{name}}');

    const refused = setChatText(doc, doc, 'en', 'info', 'Hello!');
    expect(refused.dropped).toEqual(['name']);
    expect(refused.document).toBe(doc);

    // A new language must keep the placeholders the other languages have.
    expect(setChatText(doc, doc, 'fr', 'info', 'Bonjour').dropped).toEqual([
      'name',
    ]);
    expect(
      setChatText(doc, doc, 'fr', 'info', 'Bonjour {{name}}').document.messages
        .fr
    ).toEqual({
      info: 'Bonjour {{name}}',
    });
    expect(() => setChatText(doc, doc, 'en', 'home:faq', 'x')).toThrow(
      /another namespace/
    );
  });

  it('adds nodes with fresh text keys; required links start empty and show as problems', () => {
    const added = addChatNode(doc, 'ask1', 'ask');
    expect(added.tree.nodes.ask1).toEqual({
      kind: 'ask',
      text: t('ask1.text'),
      fields: [],
      submit: t('ask1.submit'),
      next: '',
    });
    const issues = validateChatTreeDocument(added);
    expect(
      issues.filter((i) => i.nodeId === 'ask1').map((i) => i.code)
    ).toEqual(['missingTarget', 'missingText', 'missingText']);
    expect(
      addChatNode(doc, 'act', 'action', { action: 'openCart' }).tree.nodes.act
    ).toEqual({
      kind: 'action',
      action: 'openCart',
    });
    // A taken text key gets a suffix.
    const taken = addChatNode(
      { ...doc, messages: { en: { 'x.text': 'old' } } },
      'x',
      'message'
    );
    expect(taken.tree.nodes.x).toEqual({
      kind: 'message',
      text: t('x.text-2'),
    });
    expect(() => addChatNode(doc, 'menu', 'message')).toThrow(/already exists/);
    expect(() => addChatNode(doc, '1bad id', 'message')).toThrow(
      /Invalid node id/
    );
  });

  it('refuses to remove a referenced node, or clears its references on request', () => {
    expect(findNodeReferences(doc.tree, 'info').map((r) => r.kind)).toEqual([
      'node',
      'node',
      'node',
      'intent',
      'freeText',
    ]);
    expect(() => removeChatNode(doc, 'info')).toThrow(/still referenced/);
    const removed = removeChatNode(doc, 'info', { clearReferences: true });
    expect(removed.tree.nodes.info).toBeUndefined();
    expect(menu(removed).choices.map((c) => c.id)).toEqual(['b']);
    const lookup = removed.tree.nodes.lookup;
    expect(lookup?.kind === 'resolve' && lookup.next).toBeUndefined();
    expect(lookup?.kind === 'resolve' && lookup.onError).toBe('');
    expect(removed.tree.intents).toEqual([]);
    expect(removed.tree.freeText?.fallback).toBe('');
    expect(removed.messages).toBe(doc.messages);
    // An unreferenced node goes as is.
    expect(
      removeChatNode(addChatNode(doc, 'lone', 'message'), 'lone').tree.nodes
        .lone
    ).toBeUndefined();
  });

  it('adds, reorders, retargets, conditions and removes buttons', () => {
    const { document: withChoice, choiceId } = addChatChoice(doc, 'menu');
    expect(choiceId).toBe('choice-3');
    expect(menu(withChoice).choices[2]).toEqual({
      id: 'choice-3',
      label: t('menu.choice-3'),
      next: '',
    });

    const moved = moveChatChoice(withChoice, 'menu', 'choice-3', -1);
    expect(menu(moved).choices.map((c) => c.id)).toEqual([
      'a',
      'choice-3',
      'b',
    ]);
    expect(moveChatChoice(moved, 'menu', 'a', -1)).toEqual(moved);

    const retargeted = setChatChoice(moved, 'menu', 'choice-3', {
      next: 'lookup',
      when: { fact: 'signedIn', op: 'truthy' },
    });
    expect(menu(retargeted).choices[1]).toEqual({
      id: 'choice-3',
      label: t('menu.choice-3'),
      next: 'lookup',
      when: { fact: 'signedIn', op: 'truthy' },
    });
    const everyone = setChatChoice(retargeted, 'menu', 'choice-3', {
      when: null,
    });
    expect(menu(everyone).choices[1]?.when).toBeUndefined();
    expect(menu(everyone).choices[1]?.next).toBe('lookup');

    const removed = removeChatChoice(everyone, 'menu', 'choice-3');
    expect(menu(removed).choices.map((c) => c.id)).toEqual(['a', 'b']);
    expect(() => addChatChoice(doc, 'info')).toThrow(/not a menu/);
  });

  it('adds, orders, conditions and removes roots', () => {
    const two = addChatRoot(doc, 'info');
    expect(two.tree.roots).toEqual([{ node: 'menu' }, { node: 'info' }]);
    const first = moveChatRoot(two, 1, -1);
    expect(first.tree.roots.map((r) => r.node)).toEqual(['info', 'menu']);
    const guarded = setChatRootCondition(first, 0, {
      fact: 'signedIn',
      op: 'truthy',
    });
    expect(guarded.tree.roots[0]).toEqual({
      node: 'info',
      when: { fact: 'signedIn', op: 'truthy' },
    });
    expect(setChatRootCondition(guarded, 0, null).tree.roots[0]).toEqual({
      node: 'info',
    });
    expect(removeChatRoot(guarded, 0).tree.roots).toEqual([{ node: 'menu' }]);
    expect(() => addChatRoot(doc, 'nope')).toThrow(/Unknown node/);
  });

  it('sets who sees one line of a node, single text or lines', () => {
    const signedIn = { fact: 'signedIn', op: 'truthy' } as const;
    const single = setChatTextCondition(doc, 'info', 0, signedIn);
    expect(single.tree.nodes.info).toMatchObject({
      text: { key: 'info', params: { name: 'x' }, when: signedIn },
    });
    expect(
      setChatTextCondition(single, 'info', 0, null).tree.nodes.info
    ).toMatchObject({
      text: { key: 'info', params: { name: 'x' } },
    });
    const lines = setChatNode(doc, 'menu', {
      ...menu(doc),
      text: [t('a'), t('b')],
    });
    const second = setChatTextCondition(lines, 'menu', 1, signedIn);
    expect(menu(second).text).toEqual([t('a'), { key: 'b', when: signedIn }]);
    expect(Object.keys(second.tree.nodes)).toEqual(Object.keys(doc.tree.nodes));
    expect(() => setChatTextCondition(doc, 'lookup', 0, null)).toThrow(
      /no text lines/
    );
    expect(() => setChatTextCondition(doc, 'menu', 3, null)).toThrow(
      /no line 3/
    );
  });
});

describe('removeUnreferencedChatTexts', () => {
  it('removes, in every language, the texts no step uses and no lookup declares; keeps plural forms of declared ones', () => {
    const contract = {
      facts: [],
      params: [],
      actions: [],
      lookups: [{ name: 'r', texts: ['r.result'] }],
      cards: [],
    };
    const removed = removeChatNode(doc, 'info', { clearReferences: true });
    const draft: ChatTreeDocument = {
      ...removed,
      messages: Object.fromEntries(
        Object.entries(removed.messages).map(([language, texts]) => [
          language,
          { ...texts, 'r.result_one': 'One', 'r.result_other': 'Many' },
        ])
      ),
    };
    expect(validateChatTreeDocument(draft, contract).some((i) => i.code === 'unreferencedText')).toBe(true);
    const cleaned = removeUnreferencedChatTexts(draft, contract);
    for (const texts of Object.values(cleaned.messages)) {
      expect(texts).not.toHaveProperty('info');
      expect(texts).toHaveProperty('r.result_one');
      expect(texts).toHaveProperty('menu.title');
    }
    expect(validateChatTreeDocument(cleaned, contract).some((i) => i.code === 'unreferencedText')).toBe(false);
    expect(removeUnreferencedChatTexts(cleaned, contract)).toBe(cleaned);
  });
});
