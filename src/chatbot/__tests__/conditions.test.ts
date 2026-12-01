import { describe, it, expect } from 'vitest';

import { evaluateCondition } from '../conditions';

describe('evaluateCondition', () => {
  const facts = { a: 5, s: 'x', t: true, f: false, n: null, z: 0 };

  it('eq / neq', () => {
    expect(evaluateCondition({ fact: 's', op: 'eq', value: 'x' }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 's', op: 'eq', value: 'y' }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 's', op: 'neq', value: 'y' }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 's', op: 'neq', value: 'x' }, facts)).toBe(false);
  });

  it('numeric comparisons', () => {
    expect(evaluateCondition({ fact: 'a', op: 'gt', value: 4 }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 'a', op: 'gt', value: 5 }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'a', op: 'gte', value: 5 }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 'a', op: 'lt', value: 6 }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 'a', op: 'lt', value: 5 }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'a', op: 'lte', value: 5 }, facts)).toBe(true);
  });

  it('numeric comparisons are false for non-number facts', () => {
    expect(evaluateCondition({ fact: 's', op: 'gt', value: -1 }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'n', op: 'lt', value: 10 }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'missing', op: 'lte', value: 10 }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 't', op: 'gte', value: 0 }, facts)).toBe(false);
  });

  it('in', () => {
    expect(evaluateCondition({ fact: 's', op: 'in', value: ['x', 'y'] }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 's', op: 'in', value: ['y'] }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'missing', op: 'in', value: [null] }, facts)).toBe(true);
  });

  it('truthy / falsy with JS semantics', () => {
    expect(evaluateCondition({ fact: 't', op: 'truthy' }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 'z', op: 'truthy' }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'z', op: 'falsy' }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 'f', op: 'falsy' }, facts)).toBe(true);
  });

  it('missing fact compares as null', () => {
    expect(evaluateCondition({ fact: 'nope', op: 'eq', value: null }, facts)).toBe(true);
    expect(evaluateCondition({ fact: 'nope', op: 'neq', value: null }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'nope', op: 'truthy' }, facts)).toBe(false);
    expect(evaluateCondition({ fact: 'nope', op: 'falsy' }, facts)).toBe(true);
  });

  it('all / any / not, nested', () => {
    const yes = { fact: 't', op: 'truthy' } as const;
    const no = { fact: 'f', op: 'truthy' } as const;
    expect(evaluateCondition({ all: [yes, yes] }, facts)).toBe(true);
    expect(evaluateCondition({ all: [yes, no] }, facts)).toBe(false);
    expect(evaluateCondition({ any: [no, yes] }, facts)).toBe(true);
    expect(evaluateCondition({ any: [no, no] }, facts)).toBe(false);
    expect(evaluateCondition({ not: no }, facts)).toBe(true);
    expect(evaluateCondition({ all: [] }, facts)).toBe(true);
    expect(evaluateCondition({ any: [] }, facts)).toBe(false);
    expect(
      evaluateCondition(
        { all: [yes, { any: [no, { not: { all: [yes, no] } }] }] },
        facts
      )
    ).toBe(true);
    expect(
      evaluateCondition({ not: { any: [yes, no] } }, facts)
    ).toBe(false);
  });
});
