import { describe, expect, it } from 'vitest';
import type { ChatMenuNode, ChatTreeDocument } from '@donotdev/core';

import {
  addChatChoice,
  addChatGenerateText,
  addChatNode,
  addChatPromptIntent,
  addChatReply,
  addChatScopeLine,
  findNodeReferences,
  moveChatChoice,
  removeChatChoice,
  removeChatGenerateText,
  removeChatNode,
  removeChatReply,
  removeChatScopeLine,
  removeUnreferencedChatTexts,
  setChatChoice,
  setChatScopeCondition,
  setChatNode,
  setChatText,
  setChatTextCondition,
  setChatWelcome,
} from '../editor/edits';
import { validateChatTreeDocument } from '../document';

const t = (key: string) => ({ key });

const doc: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 1,
  tree: {
    version: 1,
    welcome: { public: 'menu' },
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

  it('adds nodes with fresh text keys; a lookup starts without onError (the tree\'s fallback)', () => {
    const added = addChatNode(doc, 'look', 'resolve', { resolver: 'orders' });
    expect(added.tree.nodes.look).toEqual({
      kind: 'resolve',
      resolver: 'orders',
      level: 'L2',
      pending: t('look.pending'),
    });
    const issues = validateChatTreeDocument(added);
    expect(
      issues.filter((i) => i.nodeId === 'look').map((i) => i.code)
    ).toEqual(['missingText']);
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

  it('a new prompt has an intent key; a stored prompt without one gets it (addChatPromptIntent)', () => {
    const added = addChatNode(doc, 'p', 'prompt');
    expect(added.tree.nodes.p).toEqual({
      kind: 'prompt',
      text: t('p.text'),
      answer: 'answer',
      intent: t('p.intent'),
      next: '',
    });
    expect(addChatPromptIntent(added, 'p')).toBe(added);
    // The intent is a text like the others: a language without it is reported.
    expect(
      validateChatTreeDocument(added)
        .filter((i) => i.nodeId === 'p' && i.code === 'missingText')
        .map((i) => i.params.key)
    ).toContain('p.intent');
    // A stored tree from before the intent was required (and its unused `maxLength`).
    const { intent: _intent, ...bare } = added.tree.nodes.p as { intent: unknown };
    const stored = {
      ...added,
      tree: { ...added.tree, nodes: { ...added.tree.nodes, p: { ...bare, maxLength: 40 } } },
    } as unknown as ChatTreeDocument;
    expect(
      validateChatTreeDocument(stored).filter((i) => i.nodeId === 'p').map((i) => i.code)
    ).toContain('promptIntent');
    const fixed = addChatPromptIntent(stored, 'p');
    expect(fixed.tree.nodes.p).toMatchObject({ intent: t('p.intent') });
    expect(() => addChatPromptIntent(doc, 'menu')).toThrow(/not a prompt/);
  });

  it('refuses to remove a referenced node, or clears its references on request', () => {
    expect(findNodeReferences(doc.tree, 'info').map((r) => r.kind)).toEqual([
      'node',
      'node',
      'node',
      'intent',
    ]);
    expect(() => removeChatNode(doc, 'info')).toThrow(/still referenced/);
    const removed = removeChatNode(doc, 'info', { clearReferences: true });
    expect(removed.tree.nodes.info).toBeUndefined();
    expect(menu(removed).choices.map((c) => c.id)).toEqual(['b']);
    const lookup = removed.tree.nodes.lookup;
    expect(lookup?.kind === 'resolve' && lookup.next).toBeUndefined();
    expect(lookup?.kind === 'resolve' && lookup.onError).toBeUndefined();
    expect(removed.tree.intents).toEqual([]);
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

  it("sets and clears a level's welcome step; removing a node clears its welcome entries", () => {
    const pro = setChatWelcome(doc, 'pro', 'info');
    expect(pro.tree.welcome).toEqual({ public: 'menu', pro: 'info' });
    expect(setChatWelcome(pro, 'pro', undefined).tree.welcome).toEqual({ public: 'menu' });
    expect(findNodeReferences(pro.tree, 'info')).toContainEqual({ kind: 'welcome', level: 'pro' });
    expect(
      removeChatNode(pro, 'info', { clearReferences: true }).tree.welcome
    ).toEqual({ public: 'menu' });
    expect(() => setChatWelcome(doc, 'pro', 'nope')).toThrow(/Unknown node/);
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

  it('adds and removes instruction lines and sources of a generate step', () => {
    const added = addChatGenerateText(
      addChatGenerateText(addChatNode(doc, 'free', 'generate'), 'free', 'instructions'),
      'free',
      'sources'
    );
    expect(added.tree.nodes.free).toMatchObject({
      instructions: [t('free.instructions'), t('free.instructions-2')],
      sources: ['free.source'],
    });
    const removed = removeChatGenerateText(
      removeChatGenerateText(added, 'free', 'instructions', 'free.instructions'),
      'free',
      'sources',
      'free.source'
    );
    expect(removed.tree.nodes.free).toMatchObject({
      instructions: [t('free.instructions-2')],
      sources: [],
    });
    expect(() => removeChatGenerateText(doc, 'info', 'sources', 'info')).toThrow(
      /not a generate step/
    );
  });
});

describe('scope lines and replies', () => {
  it('adds scope lines with free keys, sets who reads one, removes them', () => {
    const one = addChatScopeLine(doc);
    const two = addChatScopeLine(one);
    expect(two.tree.scope).toEqual([t('scope.1'), t('scope.2')]);
    const pro = { fact: 'isPro', op: 'truthy' } as const;
    const ruled = setChatScopeCondition(two, 1, pro);
    expect(ruled.tree.scope).toEqual([t('scope.1'), { key: 'scope.2', when: pro }]);
    expect(setChatScopeCondition(ruled, 1, null).tree.scope).toEqual([t('scope.1'), t('scope.2')]);
    expect(() => setChatScopeCondition(ruled, 5, null)).toThrow(/no scope line 5/);
    expect(removeChatScopeLine(ruled, 0).tree.scope).toEqual([{ key: 'scope.2', when: pro }]);
    expect(removeChatScopeLine(one, 0).tree).not.toHaveProperty('scope');
  });

  it("gives a reply the tree's own line, then back the framework's; publishing asks for its texts", () => {
    const own = addChatReply(doc, 'joke');
    expect(own.tree.replies).toEqual({ joke: [t('replies.joke')] });
    expect(addChatReply(own, 'joke')).toBe(own);
    const issues = validateChatTreeDocument({ ...own, tree: { ...own.tree, scope: [t('intent')] } });
    expect(issues.map((issue) => [issue.code, issue.params.key])).toEqual([
      ['missingText', 'replies.joke'],
    ]);
    expect(removeChatReply(own, 'joke').tree).not.toHaveProperty('replies');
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
