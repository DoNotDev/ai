// packages/features/ai/src/chatbot/store/__tests__/steps.test.ts

import { describe, expect, it } from 'vitest';

import { askedStep, checkAnswer, fittingArguments, formAnswers, stepsFromSchema, typedTextMax } from '../steps';
import type { ChatStepView } from '@donotdev/core';

const schema = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      title: 'Kind',
      oneOf: [
        { const: 'damaged', title: 'Damaged' },
        { const: 'missing', title: 'Missing' },
      ],
    },
    size: { type: 'string', enum: ['s', 'm'] },
    tags: {
      type: 'array',
      minItems: 1,
      maxItems: 2,
      items: { anyOf: [{ const: 'a', title: 'Apple' }, { const: 'b', title: 'Banana' }, { const: 'c', title: 'Cherry' }] },
    },
    email: { type: 'string', format: 'email', description: 'For the answer' },
    site: { type: 'string', format: 'uri' },
    day: { type: 'string', format: 'date' },
    at: { type: 'string', format: 'date-time' },
    order: { type: 'string', format: 'orderNumber' },
    qty: { type: 'integer', minimum: 1, maximum: 5 },
    gift: { type: 'boolean' },
    note: { type: 'string', maxLength: 5 },
    nested: { type: 'object', properties: {} },
  },
  required: ['kind', 'tags', 'email', 'qty'],
} as const;

describe('stepsFromSchema', () => {
  const steps = stepsFromSchema(schema, {}, { orderNumber: { pattern: '^KB-\\d{4}$' } });
  const by = (field: string) => steps.find((s) => s.field === field);

  it('one step per steppable field, in schema order; outside the subset gets none', () => {
    expect(steps.map((s) => s.field)).toEqual([
      'kind', 'size', 'tags', 'email', 'site', 'day', 'at', 'order', 'qty', 'gift', 'note',
    ]);
  });

  it('titled enum → options with titles; plain enum → values as titles', () => {
    expect(by('kind')).toMatchObject({
      kind: 'enum',
      title: 'Kind',
      required: true,
      options: [{ value: 'damaged', title: 'Damaged' }, { value: 'missing', title: 'Missing' }],
    });
    expect(by('size')).toMatchObject({ kind: 'enum', title: 'size', required: false, options: [{ value: 's', title: 's' }, { value: 'm', title: 'm' }] });
  });

  it('multi-select keeps its item bounds', () => {
    expect(by('tags')).toMatchObject({ kind: 'multi', min: 1, max: 2 });
    expect(by('tags')?.options).toHaveLength(3);
  });

  it('formats: standard ones kept, app named formats carry their pattern', () => {
    expect(by('email')).toMatchObject({ kind: 'text', format: 'email', description: 'For the answer' });
    expect(by('order')).toMatchObject({ format: 'orderNumber', pattern: '^KB-\\d{4}$' });
    expect(by('qty')).toMatchObject({ kind: 'number', integer: true, min: 1, max: 5 });
    expect(by('gift')).toMatchObject({ kind: 'boolean', required: false });
  });

  it('filled fields get no step', () => {
    expect(stepsFromSchema(schema, { kind: 'damaged', email: 'a@b.co' }).map((s) => s.field)).not.toContain('kind');
  });
});

describe('checkAnswer', () => {
  const steps = stepsFromSchema(schema, {}, { orderNumber: { pattern: '^KB-\\d{4}$' } });
  const step = (field: string) => steps.find((s) => s.field === field) as ChatStepView;

  it('empty: required refused, optional = [Passer]', () => {
    expect(checkAnswer(step('email'), '  ')).toEqual({ ok: false, reason: 'required' });
    expect(checkAnswer(step('note'), undefined)).toEqual({ ok: true, value: undefined });
  });

  it('formats and patterns', () => {
    expect(checkAnswer(step('email'), 'nope')).toEqual({ ok: false, reason: 'format' });
    expect(checkAnswer(step('email'), ' a@b.co ')).toEqual({ ok: true, value: 'a@b.co' });
    expect(checkAnswer(step('site'), 'example.com')).toEqual({ ok: false, reason: 'format' });
    expect(checkAnswer(step('site'), 'https://example.com')).toMatchObject({ ok: true });
    expect(checkAnswer(step('day'), '2026-13-45')).toEqual({ ok: false, reason: 'format' });
    expect(checkAnswer(step('day'), '2026-12-09')).toMatchObject({ ok: true });
    expect(checkAnswer(step('at'), '2026-12-09T10:00:00Z')).toMatchObject({ ok: true });
    expect(checkAnswer(step('order'), 'KB-12')).toEqual({ ok: false, reason: 'pattern' });
    expect(checkAnswer(step('order'), 'KB-1234')).toEqual({ ok: true, value: 'KB-1234' });
    expect(checkAnswer(step('note'), 'too long')).toEqual({ ok: false, reason: 'length' });
  });

  it('numbers: parsed, integer and range checked', () => {
    expect(checkAnswer(step('qty'), '3')).toEqual({ ok: true, value: 3 });
    expect(checkAnswer(step('qty'), '2,5')).toEqual({ ok: false, reason: 'format' });
    expect(checkAnswer(step('qty'), 'abc')).toEqual({ ok: false, reason: 'format' });
    expect(checkAnswer(step('qty'), 9)).toEqual({ ok: false, reason: 'range' });
  });

  it('enum: pressed value or typed title; anything else refused', () => {
    expect(checkAnswer(step('kind'), 'missing')).toEqual({ ok: true, value: 'missing' });
    expect(checkAnswer(step('kind'), 'DAMAGED')).toEqual({ ok: true, value: 'damaged' });
    expect(checkAnswer(step('kind'), 'broken')).toEqual({ ok: false, reason: 'option' });
    expect(checkAnswer(step('gift'), 'yes')).toEqual({ ok: false, reason: 'option' });
    expect(checkAnswer(step('gift'), false)).toEqual({ ok: true, value: false });
  });

  it('multi: pressed values or typed titles, deduplicated, count bounded', () => {
    expect(checkAnswer(step('tags'), ['a', 'b'])).toEqual({ ok: true, value: ['a', 'b'] });
    expect(checkAnswer(step('tags'), 'apple, Banana, apple')).toEqual({ ok: true, value: ['a', 'b'] });
    expect(checkAnswer(step('tags'), ['a', 'b', 'c'])).toEqual({ ok: false, reason: 'length' });
    expect(checkAnswer(step('tags'), ['z'])).toEqual({ ok: false, reason: 'option' });
    expect(checkAnswer(step('tags'), [])).toEqual({ ok: false, reason: 'required' });
  });
});

describe('files steps (x-mcp-file)', () => {
  const mark = { 'x-mcp-file': { accept: ['image/jpeg', 'image/png'], maxSize: 100 } };
  const filesSchema = {
    type: 'object',
    properties: {
      photo: { type: 'object', title: 'Photo', ...mark },
      photos: { type: 'array', title: 'Photos', maxItems: 2, items: { type: 'object', ...mark } },
    },
    required: ['photos'],
  } as const;
  const steps = stepsFromSchema(filesSchema, {});
  const step = (field: string) => steps.find((s) => s.field === field) as ChatStepView;
  const picked = (type: string, size: number) => new File([new Uint8Array(size)], 'p', { type });

  it('a marked property is a files step with its types, size and count; the array keeps maxItems', () => {
    expect(step('photo')).toMatchObject({ kind: 'files', title: 'Photo', required: false, accept: ['image/jpeg', 'image/png'], maxSize: 100, max: 1 });
    expect(step('photos')).toMatchObject({ kind: 'files', required: true, max: 2 });
  });

  it('checkAnswer: picked files of an accepted type and size within the count', () => {
    const ok = [picked('image/jpeg', 100), picked('image/png', 1)];
    expect(checkAnswer(step('photos'), ok)).toEqual({ ok: true, value: ok });
  });

  it('checkAnswer: a typed text, a wrong type, an oversize file refuses with file; too many with length', () => {
    expect(checkAnswer(step('photos'), 'a photo')).toEqual({ ok: false, reason: 'file' });
    expect(checkAnswer(step('photos'), ['x'])).toEqual({ ok: false, reason: 'file' });
    expect(checkAnswer(step('photos'), [picked('image/gif', 1)])).toEqual({ ok: false, reason: 'file' });
    expect(checkAnswer(step('photos'), [picked('image/png', 101)])).toEqual({ ok: false, reason: 'file' });
    expect(checkAnswer(step('photos'), [picked('image/png', 1), picked('image/png', 1), picked('image/png', 1)])).toEqual({
      ok: false,
      reason: 'length',
    });
  });

  it('checkAnswer: the references of files picked before pass the same check', () => {
    const ref = { id: 'f1', name: 'p', mimeType: 'image/png', size: 100 };
    expect(checkAnswer(step('photos'), [ref, picked('image/png', 1)])).toMatchObject({ ok: true });
    expect(checkAnswer(step('photos'), [{ ...ref, size: 101 }])).toEqual({ ok: false, reason: 'file' });
  });

  it('checkAnswer: nothing picked is required on a required step, a skip on an optional one', () => {
    expect(checkAnswer(step('photos'), [])).toEqual({ ok: false, reason: 'required' });
    expect(checkAnswer(step('photos'), undefined)).toEqual({ ok: false, reason: 'required' });
    expect(checkAnswer(step('photo'), undefined)).toEqual({ ok: true, value: undefined });
  });
});

describe('questions depending on earlier answers (x-when, x-required-when)', () => {
  const steps = stepsFromSchema(
    {
      type: 'object',
      properties: {
        purchase: { type: 'string', oneOf: [{ const: 'o1', title: 'KB-1' }, { const: 'o2', title: 'KB-2' }] },
        reason: { type: 'string', enum: ['missing', 'delivery'] },
        items: {
          type: 'array',
          'x-when': { reason: ['missing'] },
          items: { anyOf: [{ const: 'a', title: 'A', 'x-when': { purchase: ['o1'] } }, { const: 'b', title: 'B', 'x-when': { purchase: ['o2'] } }] },
        },
      },
      required: ['purchase', 'reason', 'items'],
    },
    {},
    {}
  );
  const items = steps[2];

  it('an optional question becomes required by an earlier answer', () => {
    const [text] = stepsFromSchema(
      { type: 'object', properties: { text: { type: 'string', 'x-required-when': { reason: ['other'] } } } },
      {},
      {}
    );
    expect(askedStep(text!, { reason: 'delivery' })?.required).toBe(false);
    expect(askedStep(text!, { reason: 'other' })?.required).toBe(true);
  });

  it("a form's answers: those that fit, a required choice with one option left picked", () => {
    expect(formAnswers(steps, {})).toEqual({});
    expect(formAnswers(steps, { purchase: 'o1', reason: 'missing' })).toEqual({ purchase: 'o1', reason: 'missing', items: ['a'] });
    expect(formAnswers(steps, { purchase: 'o2', reason: 'missing', items: ['a'] })).toEqual({ purchase: 'o2', reason: 'missing', items: ['b'] });
    expect(formAnswers(steps, { purchase: 'o1', reason: 'delivery', items: ['a'] })).toEqual({ purchase: 'o1', reason: 'delivery' });
  });

  it('shows the links the answers bring, the question itself unchanged', () => {
    const track = { title: 'Track', url: 'https://track.test/1' };
    const [reason] = stepsFromSchema(
      {
        type: 'object',
        properties: {
          reason: { type: 'string', enum: ['missing', 'delivery'], 'x-links': [{ ...track, 'x-when': { purchase: ['o1'], reason: ['delivery'] } }] },
        },
        required: ['reason'],
      },
      {},
      {}
    );
    expect(askedStep(reason!, { purchase: 'o1', reason: 'delivery' })?.links).toMatchObject([track]);
    expect(askedStep(reason!, { purchase: 'o1', reason: 'missing' })).not.toHaveProperty('links');
    expect(askedStep(reason!, { purchase: 'o2', reason: 'delivery' })).not.toHaveProperty('links');
    expect(checkAnswer(reason!, 'delivery')).toEqual({ ok: true, value: 'delivery' });
  });

  it('asks a step only when the earlier answers fit, with the options they leave', () => {
    expect(askedStep(items!, { purchase: 'o1', reason: 'delivery' })).toBeNull();
    expect(askedStep(items!, { purchase: 'o1', reason: 'missing' })?.options?.map((o) => o.value)).toEqual(['a']);
    expect(askedStep(items!, { purchase: 'o3', reason: 'missing' })).toBeNull();
  });

  it('drops the answers that no longer fit, keeps those without a step', () => {
    const given = { purchase: 'o1', reason: 'missing', items: ['a'], page: '/x' };
    expect(fittingArguments(steps, given)).toEqual(given);
    expect(fittingArguments(steps, { ...given, purchase: 'o2' })).toEqual({ purchase: 'o2', reason: 'missing', page: '/x' });
    expect(fittingArguments(steps, { ...given, reason: 'delivery' })).toEqual({ purchase: 'o1', reason: 'delivery', page: '/x' });
    expect(fittingArguments(steps, { purchase: 'not-mine', reason: 'missing' })).toEqual({ reason: 'missing' });
  });
});

describe('typedTextMax', () => {
  it("a text step's own maxLength, else the list's textMax (numbers and choices included)", () => {
    const text = (max?: number): ChatStepView => ({ field: 't', title: 'T', kind: 'text', required: true, ...(max ? { max } : {}) });
    expect(typedTextMax(text(4000), 300)).toBe(4000);
    expect(typedTextMax(text(), 300)).toBe(300);
    expect(typedTextMax({ field: 'n', title: 'N', kind: 'number', required: true, max: 99999 }, 300)).toBe(300);
    expect(typedTextMax(undefined, 300)).toBe(300);
  });
});
