// packages/features/ai/src/chatbot/__tests__/audience.test.ts
// Audience cut at publish (audiences = role x tier): condition reduction with fixed vs browser
// facts, reachability, lines, buttons, start points, intents, typing policy, `visited:` of removed
// nodes, texts delivered, validation of each cut and the releases built (one per role x tier x
// language).

import { describe, expect, it } from 'vitest';

import { SUBSCRIPTION_TIERS, USER_ROLES } from '@donotdev/core';
import type {
  ChatAudience,
  ChatCondition,
  ChatHostContract,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';

import {
  ChatReleaseError,
  buildChatReleases,
  chatAudienceFacts,
  chatbotAudiences,
  chatTreeDocumentFromRelease,
  cutChatMessages,
  cutChatTree,
  reduceChatCondition,
  validateChatAudiences,
} from '../audience';
import { evaluateCondition } from '../conditions';
import { findUnreferencedChatTexts, validateChatTreeDocument } from '../document';
import { validateTreeIssues } from '../validateTree';

const signedIn: ChatCondition = { fact: 'role', op: 'neq', value: 'guest' };
const guest: ChatCondition = { fact: 'role', op: 'eq', value: 'guest' };
const pro: ChatCondition = { fact: 'tier', op: 'eq', value: 'pro' };
const hasCart: ChatCondition = { fact: 'cartCount', op: 'gt', value: 0 };

describe('reduceChatCondition', () => {
  it('evaluates leaves on fixed facts with the engine evaluator, keeps the others', () => {
    expect(reduceChatCondition(signedIn, { role: 'user' })).toBe(true);
    expect(reduceChatCondition(signedIn, { role: 'guest' })).toBe(false);
    expect(reduceChatCondition(hasCart, { role: 'user' })).toEqual(hasCart);
    // A fact fixed to null is a missing fact, as at runtime.
    expect(reduceChatCondition({ fact: 'signedIn', op: 'falsy' }, { signedIn: null })).toBe(true);
    expect(
      reduceChatCondition(
        { fact: 'proStatus', op: 'in', value: ['approved', 'pending'] },
        { proStatus: 'pending' }
      )
    ).toBe(true);
  });

  it('combines all / any / not, keeping only what depends on facts not fixed', () => {
    expect(reduceChatCondition({ all: [signedIn, hasCart] }, { role: 'user' })).toEqual(
      hasCart
    );
    expect(reduceChatCondition({ all: [signedIn, hasCart] }, { role: 'guest' })).toBe(
      false
    );
    expect(reduceChatCondition({ any: [signedIn, hasCart] }, { role: 'user' })).toBe(
      true
    );
    expect(reduceChatCondition({ any: [signedIn, hasCart] }, { role: 'guest' })).toEqual(
      hasCart
    );
    expect(reduceChatCondition({ not: signedIn }, { role: 'user' })).toBe(false);
    expect(reduceChatCondition({ not: hasCart }, {})).toEqual({ not: hasCart });
    expect(reduceChatCondition({ all: [] }, {})).toBe(true);
    expect(reduceChatCondition({ any: [] }, {})).toBe(false);
    const page: ChatCondition = { fact: 'page', op: 'eq', value: '/cart' };
    expect(
      reduceChatCondition({ all: [signedIn, { any: [hasCart, page] }] }, { role: 'user' })
    ).toEqual({ any: [hasCart, page] });
  });

  it('agrees with the engine whenever the remaining facts are given', () => {
    const condition: ChatCondition = {
      any: [{ all: [signedIn, pro] }, { not: { any: [signedIn, hasCart] } }],
    };
    const fixed = { role: 'user', tier: 'free' };
    for (const cartCount of [0, 2]) {
      const reduced = reduceChatCondition(condition, fixed);
      const facts = { ...fixed, cartCount };
      const expected = evaluateCondition(condition, facts);
      expect(
        typeof reduced === 'boolean' ? reduced : evaluateCondition(reduced, facts)
      ).toBe(expected);
    }
  });
});

const t = (key: string, when?: ChatCondition) => ({ key, ...(when ? { when } : {}) });

/** A shop-like tree: guests and pros start apart, pro-only buttons, lines and typing. */
const tree: ChatTree = {
  version: 1,
  roots: [
    { when: guest, node: 'guestWelcome' },
    { when: pro, node: 'proWelcome' },
    { node: 'memberWelcome' },
    { node: 'neverReached' },
  ],
  nodes: {
    guestWelcome: { kind: 'message', text: t('guest.hi'), next: 'menu' },
    proWelcome: {
      kind: 'message',
      text: [t('pro.hi'), t('pro.cart', hasCart), t('guest.only', guest)],
      next: 'menu',
    },
    memberWelcome: { kind: 'message', text: t('member.hi'), next: 'menu' },
    menu: {
      kind: 'menu',
      text: t('menu.title'),
      choices: [
        { id: 'signup', label: t('menu.signup'), when: guest, next: 'openSignup' },
        { id: 'orders', label: t('menu.orders'), when: { all: [pro, hasCart] }, next: 'orders' },
        { id: 'advice', label: t('menu.advice'), when: pro, next: 'adviceAsk' },
        {
          id: 'again',
          label: t('menu.again'),
          when: { fact: 'visited:adviceAsk', op: 'truthy' },
          next: 'adviceAsk',
        },
        { id: 'bye', label: t('menu.bye'), next: 'bye' },
      ],
    },
    openSignup: {
      kind: 'action',
      action: 'openSignup',
      text: t('signup.line', guest),
    },
    orders: { kind: 'resolve', resolver: 'orders', level: 'L2', next: 'menu', onError: 'oops' },
    adviceAsk: {
      kind: 'prompt',
      text: t('advice.ask'),
      answer: 'clients',
      maxLength: 200,
      next: 'advice',
    },
    advice: { kind: 'resolve', resolver: 'advise', level: 'L3', next: 'menu', onError: 'oops' },
    oops: { kind: 'message', text: t('oops'), next: 'menu' },
    bye: { kind: 'message', text: t('bye') },
    sorry: { kind: 'message', text: t('sorry'), next: 'menu' },
    proFaq: { kind: 'message', text: t('pro.faq'), next: 'menu' },
    neverReached: { kind: 'message', text: t('never') },
  },
  intents: [
    { id: 'proFaq', intent: t('intent.proFaq'), when: pro, next: 'proFaq' },
    { id: 'byeIntent', intent: t('intent.bye'), next: 'bye' },
  ],
  freeText: { when: signedIn, maxLength: 300, fallback: 'sorry' },
};

const contract: ChatHostContract = {
  facts: [
    { name: 'proStatus', type: 'string' },
    { name: 'cartCount', type: 'number' },
  ],
  params: [],
  actions: [{ name: 'openSignup' }],
  lookups: [{ name: 'orders' }, { name: 'advise', texts: ['advise.result', 'advise.items'] }],
  cards: [],
};

/** Three audiences of the shop-like tree: a guest, a free member, a pro subscriber. */
const AUDIENCES: Record<'guest' | 'member' | 'pro', ChatAudience> = {
  guest: { role: 'guest', tier: 'free' },
  member: { role: 'user', tier: 'free' },
  pro: { role: 'user', tier: 'pro' },
};

const facts = (name: keyof typeof AUDIENCES) => chatAudienceFacts(AUDIENCES[name]);

describe('cutChatTree', () => {
  it('guest: guest start only, no pro buttons or nodes, no typing, no intents', () => {
    const cut = cutChatTree(tree, facts('guest'));
    expect(cut.roots).toEqual([{ node: 'guestWelcome' }]);
    expect(Object.keys(cut.nodes)).toEqual(['guestWelcome', 'menu', 'openSignup', 'bye']);
    const menu = cut.nodes.menu;
    if (menu?.kind !== 'menu') throw new Error('menu');
    // `again` read visited:adviceAsk, a node guests never reach: removed with it.
    expect(menu.choices.map((c) => c.id)).toEqual(['signup', 'bye']);
    // A condition that always holds is dropped.
    expect(menu.choices[0]?.when).toBeUndefined();
    expect(cut.freeText).toBeUndefined();
    expect(cut.intents).toBeUndefined();
    expect(cut.nodes.openSignup).toEqual({
      kind: 'action',
      action: 'openSignup',
      text: { key: 'signup.line' },
    });
    expect(validateTreeIssues(cut, contract)).toEqual([]);
  });

  it('pro: pro start (the start after an always-true one is dropped), browser facts stay', () => {
    const cut = cutChatTree(tree, facts('pro'));
    expect(cut.roots).toEqual([{ node: 'proWelcome' }]);
    expect(cut.nodes.neverReached).toBeUndefined();
    expect(cut.nodes.guestWelcome).toBeUndefined();
    // Lines: always → no condition; browser fact (cart) → kept; never → removed.
    expect(cut.nodes.proWelcome).toEqual({
      kind: 'message',
      text: [{ key: 'pro.hi' }, { key: 'pro.cart', when: hasCart }],
      next: 'menu',
    });
    const menu = cut.nodes.menu;
    if (menu?.kind !== 'menu') throw new Error('menu');
    expect(menu.choices.map((c) => [c.id, c.when])).toEqual([
      ['orders', hasCart],
      ['advice', undefined],
      ['again', { fact: 'visited:adviceAsk', op: 'truthy' }],
      ['bye', undefined],
    ]);
    expect(cut.freeText).toEqual({ when: { all: [] }, maxLength: 300, fallback: 'sorry' });
    expect(cut.intents?.map((i) => [i.id, i.when])).toEqual([
      ['proFaq', undefined],
      ['byeIntent', undefined],
    ]);
    // Reached through intents, the fallback and onError.
    for (const id of ['proFaq', 'sorry', 'oops', 'orders', 'advice', 'adviceAsk']) {
      expect(cut.nodes[id]).toBeDefined();
    }
    expect(validateTreeIssues(cut, contract)).toEqual([]);
  });

  it('member (signed in, not pro): member start, typing, no pro intent or flows', () => {
    const cut = cutChatTree(tree, facts('member'));
    expect(cut.roots).toEqual([{ node: 'memberWelcome' }]);
    expect(cut.intents?.map((i) => i.id)).toEqual(['byeIntent']);
    expect(cut.nodes.proFaq).toBeUndefined();
    expect(cut.nodes.adviceAsk).toBeUndefined();
    expect(cut.nodes.orders).toBeUndefined();
    expect(cut.nodes.sorry).toBeDefined();
  });

  it('a condition on facts the audience does not fix keeps the start points after it', () => {
    const browserRoots: ChatTree = {
      ...tree,
      roots: [{ when: hasCart, node: 'proFaq' }, { node: 'bye' }],
    };
    const cut = cutChatTree(browserRoots, facts('guest'));
    expect(cut.roots).toEqual([{ when: hasCart, node: 'proFaq' }, { node: 'bye' }]);
  });

  it('cuts every audience of a shop-like tree into a valid tree, deterministically', () => {
    for (const audience of chatbotAudiences()) {
      const first = cutChatTree(tree, chatAudienceFacts(audience));
      expect(JSON.stringify(cutChatTree(tree, chatAudienceFacts(audience)))).toBe(
        JSON.stringify(first)
      );
      expect(validateTreeIssues(first, contract)).toEqual([]);
    }
  });
});

const document: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 4,
  tree,
  contract,
  messages: {
    en: {
      'guest.hi': 'Hi',
      'pro.hi': 'Hello pro',
      'pro.faq': 'Pro answer',
      'advise.result': 'Here is my advice',
      'advise.items_one': '{{count}} product',
      'advise.items_other': '{{count}} products',
    },
    fr: { 'guest.hi': 'Salut', 'pro.faq': 'Réponse pro', 'advise.result': 'Mon conseil' },
  },
};

describe('cutChatMessages', () => {
  it('keeps the cut keys and the texts of the lookups the cut runs (plural forms with their key)', () => {
    const en = document.messages.en ?? {};
    // A guest never reaches the advice lookup: its texts stay out.
    expect(cutChatMessages(en, cutChatTree(tree, facts('guest')), contract)).toEqual({
      'guest.hi': 'Hi',
    });
    expect(cutChatMessages(en, cutChatTree(tree, facts('pro')), contract)).toEqual({
      'pro.hi': 'Hello pro',
      'pro.faq': 'Pro answer',
      'advise.result': 'Here is my advice',
      'advise.items_one': '{{count}} product',
      'advise.items_other': '{{count}} products',
    });
  });

  it('a text no step uses and no lookup declares ships nowhere and is reported', () => {
    const withStray: ChatTreeDocument = {
      ...document,
      messages: { ...document.messages, en: { ...document.messages.en, stray: 'Nobody uses me' } },
    };
    for (const release of buildChatReleases(withStray, Object.values(AUDIENCES))) {
      expect(release.messages).not.toHaveProperty('stray');
    }
    expect(findUnreferencedChatTexts(withStray, contract)).toEqual(['stray']);
    expect(
      validateChatTreeDocument(withStray, contract)
        .filter((issue) => issue.code === 'unreferencedText')
        .map((issue) => issue.params.key)
    ).toEqual(['stray']);
    // A plural form of a declared lookup text is not stray; a declared text is not either.
    expect(findUnreferencedChatTexts(document, contract)).toEqual([]);
  });
});

describe('signedIn follows the role', () => {
  const signedInFact: ChatCondition = { fact: 'signedIn', op: 'truthy' };
  const signedOutFact: ChatCondition = { fact: 'signedIn', op: 'falsy' };
  const session: ChatTree = {
    version: 1,
    roots: [{ when: signedInFact, node: 'back' }, { node: 'hello' }],
    nodes: {
      hello: {
        kind: 'menu',
        text: [t('hello'), t('hello.login', signedOutFact)],
        choices: [
          { id: 'orders', label: t('menu.orders'), when: signedInFact, next: 'orders' },
          { id: 'login', label: t('menu.login'), when: signedOutFact, next: 'bye' },
          { id: 'bye', label: t('menu.bye'), next: 'bye' },
        ],
      },
      back: { kind: 'message', text: t('back'), next: 'hello' },
      orders: { kind: 'resolve', resolver: 'orders', level: 'L2', next: 'hello', onError: 'bye' },
      faq: { kind: 'message', text: t('faq.answer'), next: 'hello' },
      sorry: { kind: 'message', text: t('sorry'), next: 'hello' },
      bye: { kind: 'message', text: t('bye') },
    },
    intents: [{ id: 'faq', intent: t('intent.faq'), next: 'faq' }],
    freeText: { when: signedInFact, maxLength: 300, fallback: 'sorry' },
  };
  const messages = Object.fromEntries(
    ['hello', 'hello.login', 'menu.orders', 'menu.login', 'menu.bye', 'back', 'faq.answer', 'sorry', 'bye', 'intent.faq'].map(
      (key) => [key, key]
    )
  );
  const doc: ChatTreeDocument = {
    tenantId: 'shop',
    namespace: 'chatbot',
    version: 1,
    tree: session,
    contract,
    messages: { en: messages },
  };

  it('fixes signedIn from the role: false for guest, true for any other role', () => {
    expect(facts('guest')).toMatchObject({ signedIn: false });
    expect(facts('member')).toMatchObject({ signedIn: true });
    expect(chatAudienceFacts({ role: 'admin', tier: 'free' })).toMatchObject({ signedIn: true });
  });

  it('a guest release has no signed-in-only node, button, line, typing, intent or text', () => {
    const [guestRelease, userRelease] = buildChatReleases(doc, [AUDIENCES.guest, AUDIENCES.member]);
    if (!guestRelease || !userRelease) throw new Error('releases');
    expect(guestRelease.tree.roots).toEqual([{ node: 'hello' }]);
    expect(Object.keys(guestRelease.tree.nodes).sort()).toEqual(['bye', 'hello']);
    const menu = guestRelease.tree.nodes.hello;
    if (menu?.kind !== 'menu') throw new Error('menu');
    expect(menu.choices.map((c) => [c.id, c.when])).toEqual([
      ['login', undefined],
      ['bye', undefined],
    ]);
    expect(guestRelease.tree.freeText).toBeUndefined();
    expect(guestRelease.tree.intents).toBeUndefined();
    for (const key of ['back', 'menu.orders', 'faq.answer', 'intent.faq', 'sorry']) {
      expect(guestRelease.messages).not.toHaveProperty(key);
    }
    expect(guestRelease.messages).toHaveProperty('hello.login');

    // A signed-in role keeps them, and loses the signed-out-only parts.
    expect(userRelease.tree.roots).toEqual([{ node: 'back' }]);
    for (const id of ['back', 'orders', 'faq', 'sorry']) expect(userRelease.tree.nodes[id]).toBeDefined();
    expect(userRelease.tree.freeText?.when).toEqual({ all: [] });
    expect(userRelease.tree.intents?.map((i) => i.id)).toEqual(['faq']);
    for (const key of ['back', 'menu.orders', 'faq.answer', 'intent.faq', 'sorry']) {
      expect(userRelease.messages).toHaveProperty(key);
    }
    expect(userRelease.messages).not.toHaveProperty('hello.login');
    expect(userRelease.messages).not.toHaveProperty('menu.login');
  });
});

describe('validateChatAudiences and buildChatReleases', () => {
  const audiences = Object.values(AUDIENCES);

  it('the audiences are every role x tier the app resolves', () => {
    const roles = Object.values(USER_ROLES);
    const tiers = Object.values(SUBSCRIPTION_TIERS);
    const all = chatbotAudiences();
    expect(all).toHaveLength(roles.length * tiers.length);
    expect(all[0]).toEqual({ role: roles[0], tier: tiers[0] });
    expect(buildChatReleases(document)).toHaveLength(all.length * 2);
  });

  it('one release per audience and language, with its role, tier and the contract', () => {
    const releases = buildChatReleases(document, audiences);
    expect(releases.map((r) => `${r.role}/${r.tier}:${r.language}`)).toEqual([
      'guest/free:en',
      'guest/free:fr',
      'user/free:en',
      'user/free:fr',
      'user/pro:en',
      'user/pro:fr',
    ]);
    const proFr = releases.find((r) => r.tier === 'pro' && r.language === 'fr');
    // guest.hi only served guests: dropped; advise.result (the reachable lookup's text) stays.
    expect(proFr?.messages).toEqual({ 'pro.faq': 'Réponse pro', 'advise.result': 'Mon conseil' });
    const memberFr = releases.find((r) => r.role === 'user' && r.tier === 'free' && r.language === 'fr');
    expect(memberFr?.messages).not.toHaveProperty('advise.result');
    expect(proFr).toMatchObject({ tenantId: 'shop', version: 4, namespace: 'chatbot', contract });
    const guestEn = releases.find((r) => r.role === 'guest' && r.language === 'en');
    expect(guestEn?.messages).not.toHaveProperty('pro.faq');
  });

  it('a release lists only the lookups its audience reaches (no unreachable text names)', () => {
    const releases = buildChatReleases(document, audiences);
    const guestEn = releases.find((r) => r.role === 'guest' && r.language === 'en');
    const memberEn = releases.find((r) => r.role === 'user' && r.tier === 'free' && r.language === 'en');
    const proEn = releases.find((r) => r.tier === 'pro' && r.language === 'en');
    // Regression: guest and non-pro releases listed the pro lookup's text names (`advise.*`).
    expect(guestEn?.contract.lookups).toEqual([]);
    expect(JSON.stringify(guestEn?.contract)).not.toContain('advise.');
    expect(memberEn?.contract.lookups).toEqual([]);
    expect(proEn?.contract.lookups).toEqual(contract.lookups);
    expect(guestEn?.contract.actions).toEqual(contract.actions);
  });

  it('an audience no start point serves is a problem tagged with that audience', () => {
    const proOnly: ChatTreeDocument = {
      ...document,
      tree: { ...tree, roots: [{ when: pro, node: 'proWelcome' }] },
    };
    const issues = validateChatAudiences(proOnly, audiences);
    expect(issues.map((i) => [i.code, i.audience])).toEqual([
      ['noRoots', 'guest/free'],
      ['noRoots', 'user/free'],
    ]);
    expect(issues[0]?.params.audience).toBe('guest/free');
    expect(() => buildChatReleases(proOnly, audiences)).toThrow(ChatReleaseError);
  });

  it('fails loud without a contract or with a malformed one', () => {
    const { contract: _contract, ...bare } = document;
    expect(validateChatAudiences(bare).map((i) => i.code)).toEqual(['noContract']);
    expect(() => buildChatReleases(bare)).toThrow(ChatReleaseError);
    const reserved: ChatTreeDocument = {
      ...document,
      contract: { ...contract, facts: [...contract.facts, { name: 'tier', type: 'string' }] },
    };
    expect(validateChatAudiences(reserved).map((i) => i.code)).toEqual(['contractReserved']);
  });
});

describe('chatTreeDocumentFromRelease', () => {
  it('one language, same document for the same bot, version, audience and language', () => {
    const [release] = buildChatReleases(document, [AUDIENCES.guest]);
    if (!release) throw new Error('release');
    const doc = chatTreeDocumentFromRelease(release);
    expect(Object.keys(doc.messages)).toEqual(['en']);
    expect(doc.version).toBe(4);
    expect(doc.contract).toEqual(release.contract);
    expect(chatTreeDocumentFromRelease({ ...release })).toBe(doc);
    expect(chatTreeDocumentFromRelease({ ...release, tier: 'pro' })).not.toBe(doc);
  });
});
