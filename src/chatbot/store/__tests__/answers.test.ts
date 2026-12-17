// packages/features/ai/src/chatbot/store/__tests__/answers.test.ts

import { describe, expect, it } from 'vitest';

import { CHAT_ERROR } from '@donotdev/core';
import type { CapabilityCard } from '@donotdev/core';

import { answersOf, cardActionsOf, cardsIn, shownContent, titled, transcriptOf } from '../answers';
import type { TranscriptTurn } from '../answers';

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const search: CapabilityCard = {
  name: 'search',
  title: 'Search',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  annotations: READ,
  fill: { query: 'message' },
};
const problem: CapabilityCard = {
  name: 'problem',
  title: 'Report a problem',
  inputSchema: { type: 'object', properties: {} },
  annotations: WRITE,
  fill: {},
  doneText: 'Received',
};
const openCart: CapabilityCard = {
  name: 'openCart',
  title: 'Open the cart',
  inputSchema: { type: 'object', properties: {} },
  annotations: READ,
  fill: {},
  browser: true,
};
const cards = [search, problem, openCart];
const cardOf = (name: string) => cards.find((card) => card.name === name);

/** Sequential ids, so the expectations can name them. */
function ids(): () => string {
  let n = 0;
  return () => `m${++n}`;
}

const AT = '2026-12-14T10:00:00.000Z';

function turn(seq: number, extra: Partial<TranscriptTurn>): TranscriptTurn {
  return { seq, at: AT, text: null, capability: null, message: null, rating: null, ...extra };
}

describe('titled', () => {
  it('keeps a button title, else takes its card title, else leaves it untitled', () => {
    expect(
      titled([{ name: 'search', title: 'Find' }, { name: 'search' }, { name: 'unknown' }], cardOf)
    ).toEqual([{ name: 'search', title: 'Find' }, { name: 'search', title: 'Search' }, { name: 'unknown' }]);
  });

  it('reads a list (none before the first)', () => {
    expect(cardsIn(null)('search')).toBeUndefined();
  });
});

describe('transcriptOf', () => {
  it('rebuilds each turn: the visitor bubble, then the answers, at the turn time', () => {
    const entries = transcriptOf(
      [
        turn(1, {
          text: 'hello?',
          message: { outcome: 'offtopic', text: 'Say more', actions: [{ name: 'search' }], typing: true },
        }),
        turn(2, {
          text: 'Report a problem',
          capability: 'problem',
          message: { resultType: 'complete', structuredContent: { ok: true } },
          rating: 'down',
        }),
      ],
      cardOf,
      ids()
    );
    expect(entries.map((e) => [e.message.id, e.message.actor, e.message.at])).toEqual([
      ['m1', 'user', AT],
      ['m2', 'bot', AT],
      ['m3', 'user', AT],
      ['m4', 'bot', AT],
    ]);
    expect(entries[1]?.message).toMatchObject({ text: 'Say more', seq: 1, actions: [{ name: 'search', title: 'Search' }] });
    // a completed write: its card's done text, « Anything else? », the visitor's rating
    expect(entries[3]?.message).toMatchObject({ text: 'Received', followUp: true, seq: 2, content: { ok: true } });
    expect(entries.map((e) => e.rating)).toEqual([null, null, null, 'down']);
  });

  it("a turn of an entity verb on a table (\"search.products\") is the verb's answer", () => {
    const entries = transcriptOf(
      [
        turn(1, {
          text: 'a serum',
          capability: 'search.products',
          message: { resultType: 'complete', structuredContent: { text: 'Found', cards: { kind: 'products', items: [] } } },
        }),
      ],
      cardOf,
      ids()
    );
    expect(entries.at(-1)?.message).toMatchObject({ actor: 'bot', capability: 'search', seq: 1, content: { text: 'Found' } });
  });

  it('shows no answer for a turn stored without one, and a browser capability as its button', () => {
    const entries = transcriptOf(
      [
        turn(1, { capability: 'rate' }),
        turn(2, { text: 'my cart', message: { outcome: 'capability', name: 'openCart', confidence: 0.9 } }),
        turn(3, { text: 'find', message: { outcome: 'capability', name: 'search', confidence: 0.9 } }),
      ],
      cardOf,
      ids()
    );
    expect(entries.map((e) => e.message.text ?? e.message.actions?.[0]?.title)).toEqual([
      'my cart',
      'Open the cart',
      'find',
    ]);
  });

  it('draws a stored error body as the store error it maps to, unnumbered', () => {
    const [said, answer] = transcriptOf(
      [turn(1, { text: 'x', capability: 'search', message: { error: 'boom', code: 'internal' }, rating: 'down' })],
      cardOf,
      ids()
    );
    expect(said?.message.text).toBe('x');
    expect(answer?.message).toMatchObject({ actor: 'bot', error: CHAT_ERROR.SERVER, capability: 'search' });
    expect(answer?.rating).toBeNull();
  });
});

describe('shownContent', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

  it('keeps the first `shown` cards of a result that holds more (live and rebuilt alike)', () => {
    const result = { resultType: 'complete' as const, structuredContent: { cards: { kind: 'product', items, shown: 2 }, group: null } };
    expect(answersOf('search', search, result)[0]?.content?.cards).toEqual({ kind: 'product', items: items.slice(0, 2), shown: 2 });
    const [, answer] = transcriptOf([turn(1, { text: 'dry skin', capability: 'search', message: result })], cardOf, ids());
    expect(answer?.message.content?.cards?.items).toEqual(items.slice(0, 2));
  });

  it('keeps cards without a shown count, and a turn stored before it, as sent', () => {
    const content = { cards: { kind: 'order', items } };
    expect(shownContent(content)).toBe(content);
    expect(shownContent({ text: 'hello' })).toEqual({ text: 'hello' });
  });
});

describe('cardActionsOf', () => {
  it("builds an item's buttons from its row; one whose field the row lacks is left out", () => {
    const actions = [
      { name: 'problem', title: 'A problem?', arguments: { kind: 'order' }, fields: { purchase: 'id' } },
      { name: 'track', fields: { tracking: 'trackingNumber' } },
    ];
    expect(cardActionsOf(actions, { id: 'o1', trackingNumber: null })).toEqual([
      { name: 'problem', title: 'A problem?', arguments: { kind: 'order', purchase: 'o1' } },
    ]);
  });
});
