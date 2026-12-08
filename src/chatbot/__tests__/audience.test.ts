// packages/features/ai/src/chatbot/__tests__/audience.test.ts
// Audiences (public < customer < pro < staff, mapped to page-access rules) and the cut per
// level at publish: level resolution, condition reduction with fixed vs browser facts,
// reachability, lines, buttons, start points, intents, typing policy, `visited:` of removed
// nodes, texts delivered, validation of each cut, the releases built (one per used level x
// language) and the release a visitor reads.

import { describe, expect, it } from 'vitest';

import { CHAT_AUDIENCES, hasRoleAccess, hasTierAccess, pickChatRelease } from '@donotdev/core';
import type {
  ChatAudience,
  ChatAudienceMap,
  ChatAudienceRule,
  ChatCondition,
  ChatHostContract,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';

import {
  ChatReleaseError,
  buildChatReleases,
  chatAudienceFacts,
  chatAudiences,
  chatAudienceRule,
  chatTreeDocumentFromRelease,
  chatVisitorAudiences,
  cutChatMessages,
  cutChatTree,
  reduceChatCondition,
  validateChatAudiences,
} from '../audience';
import { evaluateCondition } from '../conditions';
import { findUnreferencedChatTexts, validateChatTreeDocument } from '../document';
import { validateTreeIssues } from '../validateTree';

/** Customers and above (signed in). */
const signedIn: ChatCondition = { fact: 'audience', op: 'in', value: ['customer', 'pro', 'staff'] };
/** Public only (signed out). */
const guest: ChatCondition = { fact: 'audience', op: 'eq', value: 'public' };
/** Pros and above. */
const pro: ChatCondition = { fact: 'audience', op: 'in', value: ['pro', 'staff'] };
const hasCart: ChatCondition = { fact: 'cartCount', op: 'gt', value: 0 };

describe('reduceChatCondition', () => {
  it('evaluates leaves on fixed facts with the engine evaluator, keeps the others', () => {
    expect(reduceChatCondition(signedIn, { audience: 'customer' })).toBe(true);
    expect(reduceChatCondition(signedIn, { audience: 'public' })).toBe(false);
    expect(reduceChatCondition(hasCart, { audience: 'customer' })).toEqual(hasCart);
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
    expect(reduceChatCondition({ all: [signedIn, hasCart] }, { audience: 'customer' })).toEqual(
      hasCart
    );
    expect(reduceChatCondition({ all: [signedIn, hasCart] }, { audience: 'public' })).toBe(
      false
    );
    expect(reduceChatCondition({ any: [signedIn, hasCart] }, { audience: 'customer' })).toBe(
      true
    );
    expect(reduceChatCondition({ any: [signedIn, hasCart] }, { audience: 'public' })).toEqual(
      hasCart
    );
    expect(reduceChatCondition({ not: signedIn }, { audience: 'customer' })).toBe(false);
    expect(reduceChatCondition({ not: hasCart }, {})).toEqual({ not: hasCart });
    expect(reduceChatCondition({ all: [] }, {})).toBe(true);
    expect(reduceChatCondition({ any: [] }, {})).toBe(false);
    const page: ChatCondition = { fact: 'page', op: 'eq', value: '/cart' };
    expect(
      reduceChatCondition({ all: [signedIn, { any: [hasCart, page] }] }, { audience: 'customer' })
    ).toEqual({ any: [hasCart, page] });
  });

  it('agrees with the engine whenever the remaining facts are given', () => {
    const condition: ChatCondition = {
      any: [{ all: [signedIn, pro] }, { not: { any: [signedIn, hasCart] } }],
    };
    const fixed = { audience: 'customer' };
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
  welcome: { public: 'guestWelcome', customer: 'memberWelcome', pro: 'proWelcome' },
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
      next: 'menu',
    },
    orders: { kind: 'resolve', resolver: 'orders', level: 'L2', next: 'menu', onError: 'oops' },
    adviceAsk: {
      kind: 'prompt',
      text: t('advice.ask'),
      answer: 'clients',
      intent: t('advice.intent'),
      next: 'advice',
    },
    advice: { kind: 'resolve', resolver: 'advise', level: 'L3', next: 'menu', onError: 'oops' },
    oops: { kind: 'message', text: t('oops'), next: 'menu' },
    bye: { kind: 'message', text: t('bye'), next: 'menu' },
    proFaq: { kind: 'message', text: t('pro.faq'), next: 'menu' },
    neverReached: { kind: 'message', text: t('never') },
  },
  intents: [
    { id: 'proFaq', intent: t('intent.proFaq'), when: pro, next: 'proFaq' },
    { id: 'byeIntent', intent: t('intent.bye'), next: 'bye' },
  ],
  freeText: { when: signedIn },
  scope: [t('scope.all'), t('scope.pro', pro)],
};

const contract: ChatHostContract = {
  facts: [
    { name: 'proStatus', type: 'string' },
    { name: 'cartCount', type: 'number' },
  ],
  params: [],
  actions: [{ name: 'openSignup' }, { name: 'contactUs', handoff: true }],
  lookups: [{ name: 'orders' }, { name: 'advise', texts: ['advise.result', 'advise.items'] }],
  cards: [],
  // The shop's levels: customers are signed in, pros have the pro tier; no staff level.
  audiences: { customer: { required: true }, pro: { tier: 'pro' } },
};

/** The levels of the shop-like tree: a guest, a signed-in member, a pro subscriber. */
const LEVELS: Record<'guest' | 'member' | 'pro', ChatAudience> = {
  guest: 'public',
  member: 'customer',
  pro: 'pro',
};

const facts = (name: keyof typeof LEVELS) => chatAudienceFacts(LEVELS[name]);

describe('cutChatTree', () => {
  it('guest: guest welcome only, no pro buttons or nodes, no typing, no intents', () => {
    const cut = cutChatTree(tree, facts('guest'));
    expect(cut.welcome).toEqual({ public: 'guestWelcome' });
    expect(Object.keys(cut.nodes)).toEqual(['guestWelcome', 'menu', 'openSignup', 'bye']);
    const menu = cut.nodes.menu;
    if (menu?.kind !== 'menu') throw new Error('menu');
    // `again` read visited:adviceAsk, a node guests never reach: removed with it.
    expect(menu.choices.map((c) => c.id)).toEqual(['signup', 'bye']);
    // A condition that always holds is dropped.
    expect(menu.choices[0]?.when).toBeUndefined();
    expect(cut.freeText).toBeUndefined();
    expect(cut.intents).toBeUndefined();
    // No typing: no scope.
    expect(cut.scope).toBeUndefined();
    expect(cut.nodes.openSignup).toEqual({
      kind: 'action',
      action: 'openSignup',
      text: { key: 'signup.line' },
      next: 'menu',
    });
    expect(validateTreeIssues(cut, contract)).toEqual([]);
  });

  it('pro: its own welcome only, browser facts stay', () => {
    const cut = cutChatTree(tree, facts('pro'));
    expect(cut.welcome).toEqual({ pro: 'proWelcome' });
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
    expect(cut.freeText).toEqual({ when: { all: [] } });
    expect(cut.intents?.map((i) => [i.id, i.when])).toEqual([
      ['proFaq', undefined],
      ['byeIntent', undefined],
    ]);
    expect(cut.scope).toEqual([{ key: 'scope.all' }, { key: 'scope.pro' }]);
    // Reached through intents and onError.
    for (const id of ['proFaq', 'oops', 'orders', 'advice', 'adviceAsk']) {
      expect(cut.nodes[id]).toBeDefined();
    }
    expect(validateTreeIssues(cut, contract)).toEqual([]);
  });

  it('member (signed in, not pro): member welcome, typing, no pro intent or flows', () => {
    const cut = cutChatTree(tree, facts('member'));
    expect(cut.welcome).toEqual({ customer: 'memberWelcome' });
    expect(cut.intents?.map((i) => i.id)).toEqual(['byeIntent']);
    expect(cut.scope).toEqual([{ key: 'scope.all' }]);
    expect(cut.nodes.proFaq).toBeUndefined();
    expect(cut.nodes.adviceAsk).toBeUndefined();
    expect(cut.nodes.orders).toBeUndefined();
  });

  it("a level without its own welcome keeps the nearest lower level's, keyed by the level; no fixed level keeps them all", () => {
    const publicOnly: ChatTree = { ...tree, welcome: { public: 'guestWelcome' } };
    expect(cutChatTree(publicOnly, chatAudienceFacts('staff')).welcome).toEqual({ staff: 'guestWelcome' });
    expect(cutChatTree(tree, chatAudienceFacts('staff')).welcome).toEqual({ staff: 'proWelcome' });
    expect(cutChatTree(tree, {}).welcome).toEqual(tree.welcome);
  });

  it('cuts every level of a shop-like tree into a valid tree, deterministically', () => {
    for (const level of CHAT_AUDIENCES) {
      const first = cutChatTree(tree, chatAudienceFacts(level));
      expect(JSON.stringify(cutChatTree(tree, chatAudienceFacts(level)))).toBe(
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
    for (const release of buildChatReleases(withStray)) {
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

describe('generate steps and the fallback in a cut', () => {
  it('a cut keeps the fallback and a generate step with its instruction and source texts; a source no text has is `generateSource`', () => {
    const generating: ChatTree = {
      version: 1,
      welcome: { public: 'start' },
      nodes: {
        start: { kind: 'message', text: { key: 'hi' } },
        answer: { kind: 'generate', instructions: [{ key: 'gen.role' }], sources: ['gen.faq'], tier: 'fast' },
        help: { kind: 'message', text: { key: 'help' } },
      },
      intents: [{ id: 'shipping', intent: { key: 'shipping.intent' }, next: 'answer' }],
      freeText: { when: { all: [] } },
      scope: [{ key: 'scope' }],
      fallback: 'help',
    };
    const cut = cutChatTree(generating, facts('guest'));
    expect(cut.fallback).toBe('help');
    expect(Object.keys(cut.nodes)).toEqual(['start', 'answer', 'help']);
    const messages = {
      hi: 'Hi', help: 'Help', 'shipping.intent': 'FAQ', scope: 'FAQ', 'gen.role': 'You answer FAQ', 'gen.faq': 'We ship in 48h',
    };
    expect(cutChatMessages(messages, cut, contract)).toEqual(messages);
    const doc: ChatTreeDocument = { ...document, tree: generating, messages: { en: messages } };
    const { 'gen.faq': _faq, ...withoutSource } = messages;
    expect(
      validateChatTreeDocument({ ...doc, messages: { en: withoutSource } }, {})
        .filter((issue) => issue.code === 'generateSource' || issue.code === 'missingText')
        .map((issue) => [issue.code, issue.params.key])
    ).toEqual([['generateSource', 'gen.faq']]);
  });

  it("a generate step's texts take {{app}} and their own params, never a contract param (`generateParam`) nor an app text (`generateSource`)", () => {
    const tree: ChatTree = {
      version: 1,
      welcome: { public: 'start' },
      nodes: {
        start: { kind: 'message', text: { key: 'hi' } },
        answer: {
          kind: 'generate',
          instructions: [{ key: 'gen.role', params: { tone: 'warm' } }, { key: 'faq:shipping' }],
          sources: ['gen.faq'],
          tier: 'fast',
        },
      },
      intents: [{ id: 'shipping', intent: { key: 'shipping.intent' }, next: 'answer' }],
      freeText: { when: { all: [] } },
      scope: [{ key: 'scope' }],
    };
    const messages = {
      hi: 'Hi {{minimum}}',
      'shipping.intent': 'FAQ',
      scope: 'FAQ',
      'gen.role': 'You are the {{app}} assistant, {{tone}}.',
      'gen.faq': 'Orders over {{minimum}} ship free.',
    };
    const issues = validateChatTreeDocument(
      { ...document, tree, messages: { en: messages } },
      { params: [{ name: 'minimum' }] }
    ).filter((issue) => issue.nodeId === 'answer' || issue.nodeId === 'start');
    expect(issues.map((issue) => [issue.code, issue.params.key, issue.params.name])).toEqual([
      ['generateSource', 'faq:shipping', undefined],
      ['generateParam', 'gen.faq', 'minimum'],
    ]);
  });
});

describe('a level sees its own content and everything below', () => {
  const signedInFact = signedIn;
  const signedOutFact = guest;
  const session: ChatTree = {
    version: 1,
    welcome: { public: 'hello', customer: 'back' },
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
      bye: { kind: 'message', text: t('bye'), next: 'hello' },
    },
    intents: [{ id: 'help', intent: t('intent.faq'), next: 'faq' }],
    freeText: { when: signedInFact },
    scope: [t('scope.faq')],
    replies: { goodbye: [t('bye.own')] },
  };
  const messages = Object.fromEntries(
    ['hello', 'hello.login', 'menu.orders', 'menu.login', 'menu.bye', 'back', 'faq.answer', 'bye', 'intent.faq', 'scope.faq', 'bye.own'].map(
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

  it('fixes the session fact audience to the level', () => {
    expect(facts('guest')).toEqual({ audience: 'public' });
    expect(facts('member')).toEqual({ audience: 'customer' });
    expect(chatAudienceFacts('staff')).toEqual({ audience: 'staff' });
  });

  it('a public release has no customer-only node, button, line, typing, intent or text', () => {
    const [guestRelease, userRelease] = buildChatReleases(doc);
    if (!guestRelease || !userRelease) throw new Error('releases');
    expect(guestRelease.tree.welcome).toEqual({ public: 'hello' });
    expect(Object.keys(guestRelease.tree.nodes).sort()).toEqual(['bye', 'hello']);
    const menu = guestRelease.tree.nodes.hello;
    if (menu?.kind !== 'menu') throw new Error('menu');
    expect(menu.choices.map((c) => [c.id, c.when])).toEqual([
      ['login', undefined],
      ['bye', undefined],
    ]);
    expect(guestRelease.tree.freeText).toBeUndefined();
    expect(guestRelease.tree.intents).toBeUndefined();
    for (const key of ['back', 'menu.orders', 'faq.answer', 'intent.faq']) {
      expect(guestRelease.messages).not.toHaveProperty(key);
    }
    expect(guestRelease.messages).toHaveProperty('hello.login');

    // The customer level keeps them, and loses the public-only parts.
    expect(userRelease.tree.welcome).toEqual({ customer: 'back' });
    for (const id of ['back', 'orders', 'faq']) expect(userRelease.tree.nodes[id]).toBeDefined();
    expect(userRelease.tree.freeText?.when).toEqual({ all: [] });
    expect(userRelease.tree.intents?.map((i) => i.id)).toEqual(['help']);
    // The scope and the reply the tree rewords go with typing, texts included.
    expect(userRelease.tree.scope).toEqual([{ key: 'scope.faq' }]);
    expect(userRelease.tree.replies).toEqual({ goodbye: [{ key: 'bye.own' }] });
    expect(guestRelease.tree.scope).toBeUndefined();
    expect(guestRelease.tree.replies).toBeUndefined();
    for (const key of ['scope.faq', 'bye.own']) {
      expect(userRelease.messages).toHaveProperty(key);
      expect(guestRelease.messages).not.toHaveProperty(key);
    }
    for (const key of ['back', 'menu.orders', 'faq.answer', 'intent.faq']) {
      expect(userRelease.messages).toHaveProperty(key);
    }
    expect(userRelease.messages).not.toHaveProperty('hello.login');
    expect(userRelease.messages).not.toHaveProperty('menu.login');
  });

  it('a level that can type needs a scope line and a hand-over action (`noScope`, `noHandoff`)', () => {
    const { scope: _scope, ...unscoped } = session;
    const noScope: ChatTreeDocument = { ...doc, tree: unscoped };
    expect(validateChatAudiences(noScope).map((i) => [i.code, i.audience])).toEqual([
      ['noScope', 'customer'],
      ['noScope', 'pro'],
    ]);
    expect(() => buildChatReleases(noScope)).toThrow(ChatReleaseError);
    // A scope line for pros only leaves customers without one.
    const proScope: ChatTreeDocument = { ...doc, tree: { ...session, scope: [t('scope.faq', pro)] } };
    expect(validateChatAudiences(proScope).map((i) => [i.code, i.audience])).toEqual([
      ['noScope', 'customer'],
    ]);
    const noHandoff: ChatTreeDocument = {
      ...doc,
      contract: { ...contract, actions: [{ name: 'openSignup' }] },
    };
    expect(validateChatAudiences(noHandoff).map((i) => [i.code, i.audience])).toEqual([
      ['noHandoff', 'customer'],
      ['noHandoff', 'pro'],
    ]);
    // A scope key with no text in a language is a missing text, also blocking.
    const noText = { ...doc, messages: { en: { ...messages, 'scope.faq': ' ' } } };
    expect(validateChatTreeDocument(noText).map((i) => i.code)).toEqual(['missingText']);
  });
});

describe('validateChatAudiences and buildChatReleases', () => {
  it('the used levels are public and each level the contract maps', () => {
    expect(chatAudiences(contract.audiences)).toEqual(['public', 'customer', 'pro']);
    expect(chatAudiences(undefined)).toEqual(['public']);
    expect(chatAudiences({ staff: { role: 'admin' } })).toEqual(['public', 'staff']);
    expect(buildChatReleases(document)).toHaveLength(3 * 2);
  });

  it('one release per used level and language, with its level and the contract', () => {
    const releases = buildChatReleases(document);
    expect(releases.map((r) => `${r.audience}:${r.language}`)).toEqual([
      'public:en',
      'public:fr',
      'customer:en',
      'customer:fr',
      'pro:en',
      'pro:fr',
    ]);
    const proFr = releases.find((r) => r.audience === 'pro' && r.language === 'fr');
    // guest.hi only served guests: dropped; advise.result (the reachable lookup's text) stays.
    expect(proFr?.messages).toEqual({ 'pro.faq': 'Réponse pro', 'advise.result': 'Mon conseil' });
    const memberFr = releases.find((r) => r.audience === 'customer' && r.language === 'fr');
    expect(memberFr?.messages).not.toHaveProperty('advise.result');
    expect(proFr).toMatchObject({ tenantId: 'shop', version: 4, namespace: 'chatbot', contract });
    const guestEn = releases.find((r) => r.audience === 'public' && r.language === 'en');
    expect(guestEn?.messages).not.toHaveProperty('pro.faq');
  });

  it('a release lists only the lookups its level reaches (no unreachable text names)', () => {
    const releases = buildChatReleases(document);
    const guestEn = releases.find((r) => r.audience === 'public' && r.language === 'en');
    const memberEn = releases.find((r) => r.audience === 'customer' && r.language === 'en');
    const proEn = releases.find((r) => r.audience === 'pro' && r.language === 'en');
    // Regression: public and customer releases listed the pro lookup's text names (`advise.*`).
    expect(guestEn?.contract.lookups).toEqual([]);
    expect(JSON.stringify(guestEn?.contract)).not.toContain('advise.');
    expect(memberEn?.contract.lookups).toEqual([]);
    expect(proEn?.contract.lookups).toEqual(contract.lookups);
    expect(guestEn?.contract.actions).toEqual(contract.actions);
  });

  it('a level without a welcome step at or below it is a problem tagged with that level', () => {
    const proOnly: ChatTreeDocument = {
      ...document,
      tree: { ...tree, welcome: { pro: 'proWelcome' } },
    };
    const issues = validateChatAudiences(proOnly);
    expect(issues.map((i) => [i.code, i.audience])).toEqual([
      ['noWelcome', 'public'],
      ['noWelcome', 'customer'],
    ]);
    expect(issues[0]?.params.audience).toBe('public');
    expect(() => buildChatReleases(proOnly)).toThrow(ChatReleaseError);
  });

  it('a dead end blocks publishing, named with its step and level; runtime conditions count as available', () => {
    const deadEnds: ChatTreeDocument = {
      ...document,
      tree: {
        ...tree,
        nodes: {
          ...tree.nodes,
          // Guests: an action that ends the chain (typing is signed-in only).
          openSignup: { kind: 'action', action: 'openSignup' },
          // Every level reaches it from the menu; customers and pros may type, public not.
          bye: { kind: 'message', text: t('bye') },
        },
      },
    };
    const issues = validateChatAudiences(deadEnds);
    expect(issues.map((i) => [i.code, i.nodeId, i.audience])).toEqual([
      ['deadEnd', 'openSignup', 'public'],
      ['deadEnd', 'bye', 'public'],
    ]);
    expect(issues[0]?.params).toEqual({ node: 'openSignup', audience: 'public' });
    expect(() => buildChatReleases(deadEnds)).toThrow(ChatReleaseError);

    // No typing for anyone: every level's ending step is reported.
    const { freeText: _freeText, intents: _intents, ...silent } = deadEnds.tree;
    expect(
      validateChatAudiences({ ...deadEnds, tree: silent }).map((i) => `${i.audience}:${i.nodeId}`)
    ).toEqual(['public:openSignup', 'public:bye', 'customer:bye', 'pro:bye']);

    // Typing that depends on a runtime fact counts as open: no dead end.
    const runtimeTyping: ChatTree = { ...deadEnds.tree, freeText: { when: hasCart } };
    expect(validateChatAudiences({ ...deadEnds, tree: runtimeTyping })).toEqual([]);
  });

  it('a menu no button of which the level can see is a dead end; a runtime button, a lookup or a question is not', () => {
    const menus: ChatTree = {
      version: 1,
      welcome: { public: 'guestMenu', customer: 'memberMenu' },
      nodes: {
        guestMenu: {
          kind: 'menu',
          text: t('menu.title'),
          choices: [
            { id: 'pro', label: t('menu.advice'), when: pro, next: 'memberMenu' },
          ],
        },
        memberMenu: {
          kind: 'menu',
          text: t('menu.title'),
          choices: [
            { id: 'orders', label: t('menu.orders'), when: hasCart, next: 'orders' },
            { id: 'ask', label: t('menu.again'), next: 'adviceAsk' },
          ],
        },
        orders: { kind: 'resolve', resolver: 'orders', level: 'L2', onError: 'adviceAsk' },
        adviceAsk: { kind: 'prompt', text: t('advice.ask'), answer: 'clients', intent: t('advice.intent'), next: 'orders' },
      },
      scope: [t('scope.all')],
    };
    const issues = validateChatAudiences({ ...document, tree: menus });
    expect(issues.map((i) => [i.code, i.nodeId, i.audience])).toEqual([
      ['deadEnd', 'guestMenu', 'public'],
    ]);
  });

  it('fails loud without a contract or with a malformed one', () => {
    const { contract: _contract, ...bare } = document;
    expect(validateChatAudiences(bare).map((i) => i.code)).toEqual(['noContract']);
    expect(() => buildChatReleases(bare)).toThrow(ChatReleaseError);
    const reserved: ChatTreeDocument = {
      ...document,
      contract: { ...contract, facts: [...contract.facts, { name: 'audience', type: 'string' }] },
    };
    expect(validateChatAudiences(reserved).map((i) => i.code)).toEqual(['contractReserved']);
  });

  it('refuses an audience whose rule nobody or everybody passes (contractAudience)', () => {
    const withAudiences = (audience: unknown): ChatTreeDocument => ({
      ...document,
      // why: malformed maps as an untyped config could hold them
      contract: { ...contract, audiences: audience as ChatAudienceMap },
    });
    const problems = (audience: unknown) =>
      validateChatAudiences(withAudiences(audience)).map((i) => [i.code, i.params.audience]);
    expect(problems({ pro: {} })).toEqual([['contractAudience', 'pro']]);
    expect(problems({ customer: { required: false } })).toEqual([['contractAudience', 'customer']]);
    expect(problems({ staff: { role: 'boss' } })).toEqual([['contractAudience', 'staff']]);
    // `premium` has no level in COMMON_TIER_CONFIGS: can.navigate lets nobody through.
    expect(problems({ pro: { tier: 'premium' } })).toEqual([['contractAudience', 'pro']]);
    expect(problems({ pro: { tier: 'pro', validate: () => true } })).toEqual([['contractAudience', 'pro']]);
    expect(problems({ public: { required: true } })).toEqual([['contractAudience', 'public']]);
    expect(problems({ admin: { role: 'admin' } })).toEqual([['contractAudience', 'admin']]);
    expect(problems({ customer: { required: true }, pro: { tier: 'ai' }, staff: { role: 'super' } })).toEqual([]);
  });

  it('a condition on audience compares with levels only (a misspelt level is invalid)', () => {
    const menu = tree.nodes.menu;
    if (menu?.kind !== 'menu') throw new Error('menu');
    const withWhen = (when: ChatCondition): ChatTree => ({
      ...tree,
      nodes: { ...tree.nodes, menu: { ...menu, choices: [{ ...menu.choices[4]!, when }] } },
    });
    const codes = (when: ChatCondition) =>
      validateTreeIssues(withWhen(when), contract).map((i) => i.code);
    expect(codes({ fact: 'audience', op: 'eq', value: 'pros' })).toContain('invalidCondition');
    expect(codes({ fact: 'audience', op: 'in', value: ['pro', 'boss'] })).toContain('invalidCondition');
    expect(codes({ fact: 'audience', op: 'in', value: ['pro', 'staff'] })).not.toContain('invalidCondition');
  });
});

describe('chatTreeDocumentFromRelease', () => {
  it('one language, same document for the same bot, version, level and language', () => {
    const [release] = buildChatReleases(document);
    if (!release) throw new Error('release');
    const doc = chatTreeDocumentFromRelease(release);
    expect(Object.keys(doc.messages)).toEqual(['en']);
    expect(doc.version).toBe(4);
    expect(doc.contract).toEqual(release.contract);
    expect(chatTreeDocumentFromRelease({ ...release })).toBe(doc);
    expect(chatTreeDocumentFromRelease({ ...release, audience: 'pro' })).not.toBe(doc);
  });
});

/**
 * A visitor's `can.navigate` on a rule's object form (`@donotdev/auth` useAuth.ts): signed in
 * when `required`, `hasRoleAccess` (no session: no role), `hasTierAccess` (default `free`).
 */
const navigate =
  (visitor: { role?: string; tier?: string }) =>
  (rule: ChatAudienceRule): boolean =>
    !(rule.required && !visitor.role) &&
    !(rule.role && !hasRoleAccess(visitor.role, rule.role)) &&
    !(rule.tier && !hasTierAccess(visitor.tier ?? 'free', rule.tier));

describe('chatVisitorAudiences (the visitor\'s level is the last)', () => {
  const shop: ChatAudienceMap = {
    customer: { required: true },
    pro: { tier: 'pro' },
    staff: { role: 'admin' },
  };

  it('shop mapping: guest public, signed-in customer, pro tier pro, admin staff', () => {
    expect(chatVisitorAudiences(shop, navigate({}))).toEqual(['public']);
    expect(chatVisitorAudiences(shop, navigate({ role: 'user' }))).toEqual(['public', 'customer']);
    expect(chatVisitorAudiences(shop, navigate({ role: 'user', tier: 'pro' }))).toEqual([
      'public',
      'customer',
      'pro',
    ]);
    expect(chatVisitorAudiences(shop, navigate({ role: 'admin', tier: 'pro' })).at(-1)).toBe('staff');
  });

  it('role and tier hierarchy: super passes an admin rule, a higher tier a pro rule', () => {
    expect(chatVisitorAudiences(shop, navigate({ role: 'super' })).at(-1)).toBe('staff');
    expect(chatVisitorAudiences(shop, navigate({ role: 'user', tier: 'ai' })).at(-1)).toBe('pro');
    // A free admin passes customer and staff, not pro: levels are not cumulative rules.
    expect(chatVisitorAudiences(shop, navigate({ role: 'admin' }))).toEqual(['public', 'customer', 'staff']);
  });

  it('each rule form: required, role, tier, and their combination', () => {
    const levels = (audiences: ChatAudienceMap, visitor: { role?: string; tier?: string }) =>
      chatVisitorAudiences(audiences, navigate(visitor));
    expect(levels({ customer: { required: true } }, {})).toEqual(['public']);
    expect(levels({ customer: { required: true } }, { role: 'user' })).toEqual(['public', 'customer']);
    expect(levels({ staff: { role: 'admin' } }, { role: 'user' })).toEqual(['public']);
    expect(levels({ pro: { tier: 'pro' } }, {})).toEqual(['public']);
    expect(levels({ pro: { required: true, tier: 'pro' } }, { role: 'user', tier: 'pro' })).toEqual(['public', 'pro']);
    expect(levels({ pro: { role: 'user', tier: 'pro' } }, { role: 'user', tier: 'free' })).toEqual(['public']);
  });

  it('an unmapped level is never reached: the visitor falls to the next level they pass', () => {
    const noStaff: ChatAudienceMap = { customer: { required: true }, pro: { tier: 'pro' } };
    expect(chatVisitorAudiences(noStaff, navigate({ role: 'admin', tier: 'pro' }))).toEqual([
      'public',
      'customer',
      'pro',
    ]);
    expect(chatVisitorAudiences(undefined, navigate({ role: 'admin', tier: 'pro' }))).toEqual(['public']);
  });

  it('chatAudienceRule: the rule a release row carries, required written out', () => {
    expect(chatAudienceRule(shop, 'public')).toEqual({ required: false });
    expect(chatAudienceRule(shop, 'customer')).toEqual({ required: true });
    expect(chatAudienceRule(shop, 'pro')).toEqual({ tier: 'pro', required: false });
    expect(chatAudienceRule(shop, 'staff')).toEqual({ role: 'admin', required: false });
    expect(() => chatAudienceRule({ customer: { required: true } }, 'staff')).toThrow('not mapped');
  });
});

describe('pickChatRelease', () => {
  const [base] = buildChatReleases(document);
  if (!base) throw new Error('release');
  const row = (version: number, audience: ChatAudience) => ({ ...base, version, audience });

  it('the highest level of the latest version', () => {
    expect(pickChatRelease([row(5, 'customer'), row(5, 'public'), row(5, 'pro'), row(4, 'staff')])).toMatchObject({
      version: 5,
      audience: 'pro',
    });
  });

  it('a level without a row falls to the next level down; none: null', () => {
    expect(pickChatRelease([row(5, 'public'), row(5, 'customer')])).toMatchObject({ audience: 'customer' });
    expect(pickChatRelease([])).toBeNull();
  });
});
