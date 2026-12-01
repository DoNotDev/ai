import { describe, expect, it } from 'vitest';

import {
  describeChatCondition,
  fromChatClauses,
  getBuiltinChatFacts,
  toChatClauses,
} from '../editor/conditions';
import type { ChatEditorFact } from '../editor/conditions';

/** Echo translator: key + params, so the test sees what is asked. */
const t = (key: string, options?: Record<string, unknown>) =>
  options
    ? `${key.replace('chatbotEditor.', '')}(${Object.values(options).join('|')})`
    : key.replace('chatbotEditor.', '');

const facts: ChatEditorFact[] = [
  { name: 'signedIn', label: 'Signed in', type: 'boolean' },
  { name: 'orderCount', label: 'Orders', type: 'number' },
  { name: 'page', label: 'Page', type: 'string' },
];
const typeOf = (fact: string) =>
  facts.find((f) => f.name === fact)?.type ?? 'string';

describe('conditions in plain words', () => {
  it('describes every kind of condition', () => {
    expect(describeChatCondition(undefined, facts, t, 'en')).toBe(
      'condition.everyone'
    );
    expect(
      describeChatCondition({ fact: 'signedIn', op: 'truthy' }, facts, t, 'en')
    ).toBe('condition.truthy(Signed in)');
    expect(
      describeChatCondition(
        {
          all: [
            { fact: 'signedIn', op: 'falsy' },
            { fact: 'orderCount', op: 'gt', value: 0 },
          ],
        },
        facts,
        t,
        'en'
      )
    ).toBe('condition.falsy(Signed in) and condition.gt(Orders|0)');
    expect(
      describeChatCondition(
        {
          any: [
            { fact: 'page', op: 'in', value: ['home', 'cart'] },
            { not: { fact: 'unknown', op: 'eq', value: null } },
          ],
        },
        facts,
        t,
        'en'
      )
    ).toBe(
      'condition.in(Page|home or cart) or condition.not(condition.eq(unknown|∅))'
    );
  });

  it('labels the bot facts: session facts, channel, visited', () => {
    expect(getBuiltinChatFacts(['menu'], t)).toEqual([
      { name: 'role', label: 'fact.role', type: 'string' },
      { name: 'tier', label: 'fact.tier', type: 'string' },
      { name: 'signedIn', label: 'fact.signedIn', type: 'boolean' },
      { name: 'channel', label: 'fact.channel', type: 'string' },
      { name: 'visited:menu', label: 'fact.visited(menu)', type: 'boolean' },
    ]);
  });

  it('round-trips simple conditions through clauses; deeper ones are not editable as clauses', () => {
    expect(toChatClauses(undefined)).toEqual({ mode: 'all', clauses: [] });
    const any = {
      any: [
        { fact: 'orderCount', op: 'gte' as const, value: 2 },
        { fact: 'page', op: 'in' as const, value: ['home', 'cart'] },
      ],
    };
    const clauses = toChatClauses(any);
    expect(clauses).toEqual({
      mode: 'any',
      clauses: [
        { fact: 'orderCount', op: 'gte', value: '2' },
        { fact: 'page', op: 'in', value: 'home, cart' },
      ],
    });
    expect(clauses && fromChatClauses(clauses, typeOf)).toEqual(any);
    expect(
      toChatClauses({ not: { fact: 'signedIn', op: 'truthy' } })
    ).toBeNull();
    expect(toChatClauses({ all: [{ any: [] }] })).toBeNull();
  });

  it('builds a condition from clauses, skipping incomplete ones', () => {
    expect(fromChatClauses({ mode: 'all', clauses: [] }, typeOf)).toBeNull();
    expect(
      fromChatClauses(
        {
          mode: 'all',
          clauses: [
            { fact: 'signedIn', op: 'truthy', value: '' },
            { fact: 'orderCount', op: 'gt', value: '' },
          ],
        },
        typeOf
      )
    ).toEqual({ fact: 'signedIn', op: 'truthy' });
    expect(
      fromChatClauses(
        {
          mode: 'all',
          clauses: [{ fact: 'orderCount', op: 'eq', value: '3' }],
        },
        typeOf
      )
    ).toEqual({ fact: 'orderCount', op: 'eq', value: 3 });
  });
});
