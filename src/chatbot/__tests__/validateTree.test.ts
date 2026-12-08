import { describe, it, expect } from 'vitest';
import type { ChatCondition, ChatNode, ChatTree } from '@donotdev/core';

import { isValidCondition, validateTree, validateTreeIssues } from '../validateTree';

const t = (key: string) => ({ key });

function tree(
  nodes: Record<string, ChatNode>,
  extra: Partial<ChatTree> = {}
): ChatTree {
  return { version: 1, welcome: { public: 'start' }, nodes, scope: [t('scope')], ...extra };
}

const valid = tree({
  start: {
    kind: 'menu',
    choices: [{ id: 'c1', label: t('c1'), next: 'ask' }],
  },
  ask: {
    kind: 'prompt',
    answer: 'q',
    intent: t('q.intent'),
    next: 'res',
  },
  res: {
    kind: 'resolve',
    resolver: 'r',
    level: 'L2',
    onError: 'err',
    next: 'act',
  },
  act: { kind: 'action', action: 'open' },
  err: { kind: 'message', text: t('err') },
});

describe('validateTree', () => {
  it('valid tree gives no errors', () => {
    expect(validateTree(valid)).toEqual([]);
    expect(
      validateTree(valid, {
        lookups: [{ name: 'r' }],
        actions: [{ name: 'open' }, { name: 'contact', handoff: true }],
      })
    ).toEqual([]);
  });

  it('prompt node: next must exist, an answer key and an intent', () => {
    const errors = validateTree(
      tree({
        start: { kind: 'prompt', answer: '', next: 'nowhere' },
      } as unknown as Record<string, ChatNode>)
    ).join('\n');
    expect(errors).toMatch(/next.*nowhere/);
    expect(errors).toMatch(/needs an answer key/);
    expect(errors).toMatch(/needs an intent/);
    expect(
      validateTree(
        tree({
          start: {
            kind: 'prompt',
            answer: 'about',
            intent: t('about.intent'),
            next: 'end',
          },
          end: { kind: 'message', text: t('end') },
        })
      )
    ).toEqual([]);
  });

  it('version mismatch', () => {
    const bad = { ...valid, version: 2 } as unknown as ChatTree;
    expect(validateTree(bad).join('\n')).toMatch(/version 2/);
  });

  it('no welcome step', () => {
    expect(validateTree({ ...valid, welcome: {} })).toContain(
      'Tree has no welcome step'
    );
  });

  it('missing node references everywhere', () => {
    const bad = tree(
      {
        start: { kind: 'message', text: t('a'), next: 'm1' },
        menu: {
          kind: 'menu',
          choices: [{ id: 'c', label: t('c'), next: 'm2' }],
        },
        act: { kind: 'action', action: 'x', next: 'm3' },
        ask: { kind: 'prompt', answer: 'a', intent: t('a'), next: 'm4' },
        res: {
          kind: 'resolve',
          resolver: 'r',
          level: 'L3',
          next: 'm5',
          onError: 'm6',
        },
      },
      {
        welcome: { public: 'm0' },
        intents: [{ id: 'i', intent: t('i'), next: 'm7' }],
        freeText: {
          when: { fact: 'a', op: 'truthy' },
        },
      }
    );
    const msg = validateTree(bad).join('\n');
    for (let i = 0; i <= 7; i++) expect(msg).toContain(`"m${i}"`);
  });

  it('duplicate choice ids', () => {
    const bad = tree({
      start: {
        kind: 'menu',
        choices: [
          { id: 'c', label: t('a'), next: 'start' },
          { id: 'c', label: t('b'), next: 'start' },
        ],
      },
    });
    expect(validateTree(bad).join('\n')).toMatch(/duplicate choice id "c"/);
  });

  it('a menu with more than 10 buttons (WhatsApp list limit) is an issue on its node', () => {
    const choices = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ id: `c${i}`, label: t(`c${i}`), next: 'start' }));
    expect(validateTreeIssues(tree({ start: { kind: 'menu', choices: choices(10) } }))).toEqual([]);
    expect(validateTreeIssues(tree({ start: { kind: 'menu', choices: choices(11) } }))).toEqual([
      {
        code: 'menuRows',
        message: 'Node "start" has 11 buttons (at most 10)',
        params: { count: 11, max: 10 },
        nodeId: 'start',
      },
    ]);
  });

  it('lookup (resolver) and action names against the contract', () => {
    const msg = validateTree(valid, { lookups: [], actions: [] }).join('\n');
    expect(msg).toMatch(/unregistered resolver "r"/);
    expect(msg).toMatch(/unregistered action "open"/);
    expect(validateTree(valid, {})).toEqual([]);
  });

  it('propose step: references, source, cut, max and level', () => {
    const step = (over: Record<string, unknown>) =>
      tree({
        start: {
          kind: 'propose',
          source: 'products',
          intent: { key: 'i' },
          results: { key: 'r' },
          followUp: { key: 'f' },
          none: { key: 'n' },
          onError: 'start',
          level: 'L3',
          ...over,
        },
      } as unknown as Record<string, ChatNode>);
    const codes = (t: ChatTree, contract?: Parameters<typeof validateTreeIssues>[1]) =>
      validateTreeIssues(t, contract).map((issue) => issue.code);
    expect(codes(step({}), { sources: [{ name: 'products', card: 'product' }] })).toEqual([]);
    expect(codes(step({}), {})).toEqual(['unregisteredSource']);
    expect(codes(step({ onError: 'gone', noneNext: 'nowhere' }))).toEqual(['missingTarget', 'missingTarget']);
    expect(codes(step({ cut: 5, max: 0, level: 'L2' }))).toEqual([
      'proposeLevel',
      'proposeCut',
      'proposeMax',
    ]);
    // A stored step may still carry the removed `maxLength`: ignored.
    expect(codes(step({ maxLength: 600 }), { sources: [{ name: 'products', card: 'product' }] })).toEqual([]);
    expect(codes(step({ intent: { key: 'i', alt: ['j'] }, followUp: { key: 'f', alt: ['g'] } }))).toEqual([
      'altNotAllowed',
    ]);
  });

  it('a tree that takes typed text needs a scope and a hand-over action (`noScope`, `noHandoff`)', () => {
    const codes = (checked: ChatTree, actions?: { name: string; handoff?: boolean }[]) =>
      validateTreeIssues(checked, actions ? { actions } : undefined).map((issue) => issue.code);
    const { scope: _scope, ...unscoped } = valid;
    // A prompt takes typed text, and so does a typing policy.
    expect(codes(unscoped)).toEqual(['noScope']);
    expect(codes({ ...unscoped, scope: [] })).toEqual(['noScope']);
    const buttonsOnly = tree({ start: { kind: 'message', text: t('hi') } });
    const { scope: _none, ...bare } = buttonsOnly;
    expect(codes(bare)).toEqual([]);
    expect(codes({ ...bare, freeText: { when: { all: [] } } })).toEqual(['noScope']);
    // Against the contract's actions: one must hand over to a person.
    expect(codes(valid, [{ name: 'open' }])).toEqual(['noHandoff']);
    expect(codes(valid, [{ name: 'open' }, { name: 'contact', handoff: true }])).toEqual([]);
    expect(codes(bare, [{ name: 'open' }])).toEqual([]);
  });

  it('knowledge (the reserved faq intent) needs typed text (`knowledgeTyping`), then the hand-over like any typed text', () => {
    const codes = (checked: ChatTree, actions?: { name: string; handoff?: boolean }[]) =>
      validateTreeIssues(checked, actions ? { actions } : undefined).map((issue) => issue.code);
    const { scope: _none, ...bare } = tree({ start: { kind: 'message', text: t('hi') } });
    expect(codes({ ...bare, knowledge: true })).toEqual(['knowledgeTyping']);
    expect(codes({ ...bare, knowledge: false })).toEqual([]);
    const typing: ChatTree = { ...bare, knowledge: true, freeText: { when: { all: [] } }, scope: [t('scope')] };
    expect(codes(typing)).toEqual([]);
    expect(codes(typing, [{ name: 'open' }])).toEqual(['noHandoff']);
    expect(codes(typing, [{ name: 'contact', handoff: true }])).toEqual([]);
  });

  it('the hand-over is the engine\'s: a step running a hand-over action is refused; a reply to @contact has no label, every other reply has one', () => {
    const actions = [{ name: 'open' }, { name: 'mailSoHee', handoff: true }];
    const codes = (checked: ChatTree) =>
      validateTreeIssues(checked, { actions }).map((issue) => [issue.code, issue.params.name ?? issue.params.id]);
    const handoffStep = tree({
      start: {
        kind: 'menu',
        text: t('hi'),
        choices: [
          { id: 'mail', label: t('mail'), next: 'mail' },
          { id: 'write', next: '@contact' },
        ],
      },
      mail: { kind: 'action', action: 'mailSoHee', text: t('opening') },
    });
    expect(codes(handoffStep)).toEqual([['handoffNode', 'mailSoHee']]);
    const labels = tree({
      start: {
        kind: 'menu',
        text: t('hi'),
        choices: [
          { id: 'write', label: t('write'), next: '@contact' },
          { id: 'bare', next: 'start' },
        ],
      },
    });
    expect(codes(labels)).toEqual([
      ['contactChoiceLabel', 'write'],
      ['choiceLabel', 'bare'],
    ]);
    // contactButton is a button title: one line.
    const twoTitles = { ...labels, replies: { contactButton: [t('a'), t('b')] } } as ChatTree;
    expect(codes(twoTitles)).toContainEqual(['reply', 'contactButton']);
  });

  it('a generate step: instructions (`generateInstructions`), a known tier (`generateTier`), reached only from an intent (`generateFromButton`)', () => {
    const codes = (checked: ChatTree) =>
      validateTreeIssues(checked).map((issue) => [issue.code, issue.params.from ?? issue.params.tier ?? '']);
    const answer = { kind: 'generate', instructions: [t('role')], sources: ['faq'], tier: 'fast' } as const;
    const ok = tree(
      { start: { kind: 'menu', text: t('hi'), choices: [{ id: 'a', label: t('a'), next: 'start' }] }, answer },
      { intents: [{ id: 'shipping', intent: t('shipping'), next: 'answer' }], freeText: { when: { all: [] } } }
    );
    expect(codes(ok)).toEqual([]);
    expect(
      codes({ ...ok, nodes: { ...ok.nodes, answer: { ...answer, instructions: [], tier: 'huge' } } } as unknown as ChatTree)
    ).toEqual([
      ['generateInstructions', ''],
      ['generateTier', 'huge'],
    ]);
    const fromButton = tree(
      {
        start: { kind: 'menu', text: t('hi'), choices: [{ id: 'a', label: t('a'), next: 'answer' }] },
        chain: { kind: 'message', text: t('m'), next: 'answer' },
        answer,
      },
      { welcome: { public: 'start', pro: 'answer' }, fallback: 'answer' }
    );
    expect(codes(fromButton)).toEqual([
      ['generateFromButton', 'welcome'],
      ['generateFromButton', 'fallback'],
      ['generateFromButton', 'choice'],
      ['generateFromButton', 'next'],
    ]);
  });

  it('the fallback is a node of the tree (`missingTarget`), never an action step (`fallbackAction`)', () => {
    const codes = (checked: ChatTree) =>
      validateTreeIssues(checked).map((issue) => [issue.code, issue.params.target]);
    const nodes = {
      start: { kind: 'message', text: t('hi') },
      act: { kind: 'action', action: 'open', label: t('open') },
    } as const;
    expect(codes(tree(nodes, { fallback: 'start' }))).toEqual([]);
    expect(codes(tree(nodes, { fallback: 'ghost' }))).toEqual([['missingTarget', 'ghost']]);
    expect(codes(tree(nodes, { fallback: 'act' }))).toEqual([['fallbackAction', 'act']]);
  });

  it('a tree intent may not take a reserved id (`reservedIntent`)', () => {
    const reserved = { ...valid, intents: [{ id: 'contact', intent: t('c'), next: 'err' }] };
    expect(validateTreeIssues(reserved).map((issue) => [issue.code, issue.params.id])).toEqual([
      ['reservedIntent', 'contact'],
    ]);
  });

  it('replies name engine replies with at least one line (`reply`); scope and reply lines are checked like node lines', () => {
    const replies = {
      ...valid,
      replies: { joke: [t('own.joke')], nope: [t('x')], thanks: [] },
    } as unknown as ChatTree;
    expect(validateTreeIssues(replies).map((issue) => [issue.code, issue.params.id])).toEqual([
      ['reply', 'nope'],
      ['reply', 'thanks'],
    ]);
    const lines: ChatTree = {
      ...valid,
      scope: [{ key: 's', when: { fact: 'pro', op: 'truthy' } }, { key: 'b', when: { op: 'nope' } as never }],
      replies: { goodbye: [{ key: 'g', alt: ['g2', 'g3', 'g4'] }] },
    };
    expect(validateTreeIssues(lines, { facts: [] }).map((issue) => issue.code)).toEqual([
      'undeclaredFact',
      'invalidCondition',
      'tooManyWordings',
    ]);
  });

  it('a prompt needs an intent (`promptIntent`, from JSON); a stored `maxLength` is ignored', () => {
    const prompt = (over: Record<string, unknown>) =>
      tree({
        start: { kind: 'prompt', answer: 'a', next: 'start', ...over },
      } as unknown as Record<string, ChatNode>);
    const codes = (t: ChatTree) => validateTreeIssues(t).map((issue) => issue.code);
    expect(codes(prompt({}))).toEqual(['promptIntent']);
    expect(codes(prompt({ intent: { key: '' } }))).toEqual(['promptIntent']);
    expect(validateTreeIssues(prompt({})).map((issue) => issue.nodeId)).toEqual(['start']);
    expect(codes(prompt({ intent: t('a.intent'), maxLength: 40 }))).toEqual([]);
    expect(codes(prompt({ intent: { key: 'a.intent', alt: ['b'] } }))).toEqual(['altNotAllowed']);
  });

  it('resolve node at L0 (from JSON)', () => {
    const bad = tree({
      start: { kind: 'resolve', resolver: 'r', level: 'L0', onError: 'start' },
    } as unknown as Record<string, ChatNode>);
    expect(validateTree(bad).join('\n')).toMatch(/cannot be level L0/);
  });

  it('freeText has no length of its own (the framework limit); maxMessages must be positive', () => {
    const open = tree(
      { start: { kind: 'message', text: t('a') } },
      { freeText: { when: { fact: 'a', op: 'truthy' } } }
    );
    expect(validateTree(open)).toEqual([]);
    const bad = tree(
      { start: { kind: 'message', text: t('a') } },
      { freeText: { when: { fact: 'a', op: 'truthy' }, maxMessages: 0 } }
    );
    expect(validateTree(bad)).toEqual(['freeText maxMessages must be positive']);
  });

  it('issues carry a code, params and their node (tree-level ones have none)', () => {
    const bad = tree(
      {
        start: {
          kind: 'menu',
          choices: [{ id: 'c', label: t('c'), next: '' }],
        },
        act: { kind: 'action', action: 'nope' },
      },
      { welcome: { public: 'start', pro: 'gone' } }
    );
    expect(validateTreeIssues(bad, { actions: ['open'] })).toEqual([
      {
        code: 'missingTarget',
        message: 'Welcome "pro" points to missing node "gone"',
        params: { from: 'welcome', id: 'pro', target: 'gone' },
      },
      {
        code: 'missingTarget',
        message: 'Node "start" choice "c" next points to missing node ""',
        params: { from: 'choice', id: 'c', target: '' },
        nodeId: 'start',
      },
      {
        code: 'unregisteredAction',
        message: 'Node "act" uses unregistered action "nope"',
        params: { name: 'nope' },
        nodeId: 'act',
      },
    ]);
    expect(validateTree(bad, { actions: ['open'] })).toEqual(
      validateTreeIssues(bad, { actions: ['open'] }).map(
        (issue) => issue.message
      )
    );
  });

  it('flags malformed conditions on node lines and buttons', () => {
    const bad = tree({
      start: {
        kind: 'menu',
        text: [
          t('ok'),
          { key: 'pro', when: { fact: 'isPro', op: 'truthy' } },
          { key: 'bad', when: { fact: '', op: 'truthy' } },
        ],
        choices: [
          { id: 'c', label: t('c'), next: 'start', when: { fact: 'n', op: 'gt', value: 'x' } as unknown as ChatCondition },
          { id: 'd', label: t('d'), next: 'start', when: { all: [{ fact: 'n', op: 'in', value: [1, 'a'] }] } },
        ],
      },
    });
    const issues = validateTreeIssues(bad).filter((issue) => issue.code === 'invalidCondition');
    expect(issues.map((issue) => [issue.nodeId, issue.params])).toEqual([
      ['start', { part: 'text', id: 3 }],
      ['start', { part: 'choice', id: 'c' }],
    ]);
    expect(isValidCondition({ not: { any: [{ fact: 'a', op: 'eq', value: null }] } })).toBe(true);
    expect(isValidCondition({ fact: 'a', op: 'nope' } as unknown as ChatCondition)).toBe(false);
  });
});

