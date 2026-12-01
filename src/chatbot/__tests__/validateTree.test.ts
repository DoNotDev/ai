import { describe, it, expect } from 'vitest';
import type { ChatCondition, ChatNode, ChatTree } from '@donotdev/core';

import { isValidCondition, validateTree, validateTreeIssues } from '../validateTree';

const t = (key: string) => ({ key });

function tree(
  nodes: Record<string, ChatNode>,
  extra: Partial<ChatTree> = {}
): ChatTree {
  return { version: 1, roots: [{ node: 'start' }], nodes, ...extra };
}

const valid = tree({
  start: {
    kind: 'menu',
    choices: [{ id: 'c1', label: t('c1'), next: 'ask' }],
  },
  ask: {
    kind: 'ask',
    fields: [{ id: 'q', kind: 'text', label: t('q'), maxLength: 50 }],
    submit: t('go'),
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
        actions: [{ name: 'open' }],
      })
    ).toEqual([]);
  });

  it('prompt node: next must exist, answer key and a positive maxLength', () => {
    const errors = validateTree(
      tree({
        start: { kind: 'prompt', answer: '', maxLength: 0, next: 'nowhere' },
      })
    ).join('\n');
    expect(errors).toMatch(/next.*nowhere/);
    expect(errors).toMatch(/needs an answer key/);
    expect(errors).toMatch(/positive maxLength/);
    expect(
      validateTree(
        tree({
          start: {
            kind: 'prompt',
            answer: 'about',
            maxLength: 50,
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

  it('no roots', () => {
    expect(validateTree({ ...valid, roots: [] })).toContain(
      'Tree has no roots'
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
        ask: { kind: 'ask', fields: [], submit: t('s'), next: 'm4' },
        res: {
          kind: 'resolve',
          resolver: 'r',
          level: 'L3',
          next: 'm5',
          onError: 'm6',
        },
      },
      {
        roots: [{ node: 'm0' }],
        intents: [{ id: 'i', intent: t('i'), next: 'm7' }],
        freeText: {
          when: { fact: 'a', op: 'truthy' },
          maxLength: 10,
          fallback: 'm8',
        },
      }
    );
    const msg = validateTree(bad).join('\n');
    for (let i = 0; i <= 8; i++) expect(msg).toContain(`"m${i}"`);
  });

  it('duplicate choice ids and field ids', () => {
    const bad = tree({
      start: {
        kind: 'menu',
        choices: [
          { id: 'c', label: t('a'), next: 'ask' },
          { id: 'c', label: t('b'), next: 'ask' },
        ],
      },
      ask: {
        kind: 'ask',
        fields: [
          { id: 'f', kind: 'text', label: t('a'), maxLength: 5 },
          { id: 'f', kind: 'text', label: t('b'), maxLength: 5 },
        ],
        submit: t('s'),
        next: 'start',
      },
    });
    const msg = validateTree(bad).join('\n');
    expect(msg).toMatch(/duplicate choice id "c"/);
    expect(msg).toMatch(/duplicate field id "f"/);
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

  it('resolve node at L0 (from JSON)', () => {
    const bad = tree({
      start: { kind: 'resolve', resolver: 'r', level: 'L0', onError: 'start' },
    } as unknown as Record<string, ChatNode>);
    expect(validateTree(bad).join('\n')).toMatch(/cannot be level L0/);
  });

  it('text fields and freeText need a positive maxLength', () => {
    const bad = tree(
      {
        start: {
          kind: 'ask',
          fields: [{ id: 'q', kind: 'text', label: t('q'), maxLength: 0 }],
          submit: t('s'),
          next: 'start',
        },
      },
      {
        freeText: {
          when: { fact: 'a', op: 'truthy' },
          maxLength: -1,
          fallback: 'start',
        },
      }
    );
    const msg = validateTree(bad).join('\n');
    expect(msg).toMatch(/text field "q" needs a positive maxLength/);
    expect(msg).toMatch(/freeText needs a positive maxLength/);
  });

  it('image fields need accepted types and a positive maxBytes; maxMessages must be positive', () => {
    const bad = tree(
      {
        start: {
          kind: 'ask',
          fields: [
            { id: 'p', kind: 'image', label: t('p'), accept: [], maxBytes: 0 },
          ],
          submit: t('s'),
          next: 'start',
        },
      },
      {
        freeText: {
          when: { fact: 'a', op: 'truthy' },
          maxLength: 10,
          maxMessages: 0,
          fallback: 'start',
        },
      }
    );
    const msg = validateTree(bad).join('\n');
    expect(msg).toMatch(/image field "p" needs accepted types/);
    expect(msg).toMatch(/image field "p" needs a positive maxBytes/);
    expect(msg).toMatch(/freeText maxMessages must be positive/);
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
      { roots: [{ node: 'start' }, { node: 'gone' }] }
    );
    expect(validateTreeIssues(bad, { actions: ['open'] })).toEqual([
      {
        code: 'missingTarget',
        message: 'Root #1 points to missing node "gone"',
        params: { from: 'root', id: 2, target: 'gone' },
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

