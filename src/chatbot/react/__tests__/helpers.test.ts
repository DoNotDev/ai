import { describe, expect, it } from 'vitest';
import { BREAKPOINT_THRESHOLDS } from '@donotdev/core';

import type { ChatEngineState, ChatMessage } from '../../types';
import {
  CHAT_PACE,
  COMPACT_QUERY,
  getPaceDelay,
  getRevealTimes,
  getShownCount,
  getActiveMessageId,
  getChoicePicks,
  getAnnouncement,
  isWelcomeState,
  sameFacts,
  splitLinks,
  buildTranscript,
  getChoiceLayout,
  getMessageLayouts,
  getTicks,
  transcriptFileName,
} from '../helpers';

const msg = (
  id: string,
  actor: 'bot' | 'user',
  nodeId: string,
  outputs: ChatMessage['outputs'] = []
): ChatMessage => ({ id, actor, nodeId, outputs, at: '2026-01-01T00:00:00Z' });

const stateOf = (over: Partial<ChatEngineState>): ChatEngineState => ({
  status: 'waiting',
  messages: [],
  currentNodeId: null,
  answers: {},
  canType: false,
  conversationId: 'c1',
  ...over,
});

describe('getActiveMessageId', () => {
  const messages = [
    msg('1', 'bot', 'menu'),
    msg('2', 'user', 'menu'),
    msg('3', 'bot', 'menu'),
  ];
  it('picks the last bot message of the current node while waiting', () => {
    expect(
      getActiveMessageId(stateOf({ messages, currentNodeId: 'menu' }))
    ).toBe('3');
  });
  it('is null when not waiting', () => {
    expect(
      getActiveMessageId(
        stateOf({ messages, currentNodeId: 'menu', status: 'running' })
      )
    ).toBeNull();
    expect(getActiveMessageId(stateOf({ messages }))).toBeNull();
  });
});

describe('getAnnouncement', () => {
  const text = (key: string) => ({ type: 'text' as const, text: { key } });
  const messages = [
    msg('1', 'bot', 'a', [text('old')]),
    msg('2', 'user', 'a'),
    msg('3', 'bot', 'b', [text('one')]),
    msg('4', 'bot', 'c', [text('two')]),
  ];
  it('announces bot texts since the last user message once the node finished', () => {
    expect(getAnnouncement(messages, 'waiting')).toEqual({
      id: '4',
      texts: [{ key: 'one' }, { key: 'two' }],
    });
  });
  it('is silent while running, idle or when the last message is the visitor', () => {
    expect(getAnnouncement(messages, 'running')).toBeNull();
    expect(getAnnouncement(messages, 'idle')).toBeNull();
    expect(getAnnouncement(messages.slice(0, 2), 'waiting')).toBeNull();
  });
});

describe('facts comparison', () => {
  it('compares by value', () => {
    expect(sameFacts({ a: 1, b: null }, { a: 1, b: null })).toBe(true);
    expect(sameFacts({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameFacts({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
});

describe('splitLinks', () => {
  it('keeps plain text whole and cuts URLs and e-mail addresses out, without trailing punctuation', () => {
    expect(splitLinks('No link here')).toEqual([{ kind: 'text', value: 'No link here' }]);
    expect(splitLinks('Write to so@hee.com, or see https://shop.example/fr/catalogue.')).toEqual([
      { kind: 'text', value: 'Write to ' },
      { kind: 'email', value: 'so@hee.com' },
      { kind: 'text', value: ', or see ' },
      { kind: 'url', value: 'https://shop.example/fr/catalogue' },
      { kind: 'text', value: '.' },
    ]);
  });
});

describe('buildTranscript', () => {
  const tt = (text: { key: string }) => `<${text.key}>`;
  const labels = { tt, botName: 'Bot', youName: 'You', results: (n: number) => `${n} results`, time: () => '10:00' };

  it('one line per text, typed message and result list', () => {
    const messages: ChatMessage[] = [
      { id: '1', actor: 'bot', nodeId: 'menu', at: 'a', outputs: [{ type: 'text', text: { key: 'hi' } }, { type: 'choices', nodeId: 'menu', choices: [] }] },
      { id: '2', actor: 'user', nodeId: 'menu', at: 'b', outputs: [{ type: 'userText', value: 'dry skin' }] },
      { id: '5', actor: 'bot', nodeId: 'res', at: 'e', outputs: [{ type: 'cards', kind: 'product', items: [{}, {}] }, { type: 'action', action: 'x' }] },
    ];
    expect(buildTranscript(messages, labels).split('\n')).toEqual([
      '[10:00] Bot: <hi>',
      '[10:00] You: dry skin',
      '[10:00] Bot: 2 results',
    ]);
  });
});

describe('WhatsApp transcript layout', () => {
  const text = (key: string) => [{ type: 'text' as const, text: { key } }];
  const at = (iso: string, m: ChatMessage): ChatMessage => ({ ...m, at: iso });

  it('groups consecutive messages of one sender; a new sender starts a group; no day pills', () => {
    const messages = [
      at('2026-11-29T10:00:00', msg('1', 'bot', 'a', text('hi'))),
      at('2026-11-30T10:00:00', msg('2', 'bot', 'a', text('menu'))),
      at('2026-11-30T10:00:01', msg('3', 'bot', 'b', text('more'))),
      // An action alone shows nothing: no layout, the group goes on through it.
      at('2026-11-30T10:00:02', msg('4', 'bot', 'c', [{ type: 'action', action: 'open' }])),
      at('2026-11-30T10:00:03', msg('5', 'bot', 'd', text('after'))),
      at('2026-11-30T10:01:00', msg('6', 'user', 'd', text('pick'))),
      at('2026-11-30T10:01:01', msg('7', 'user', 'd', [{ type: 'userText', value: 'typed' }])),
      at('2026-11-30T10:02:00', msg('8', 'bot', 'e', text('answer'))),
    ];
    expect(getMessageLayouts(messages)).toEqual([
      { groupStart: true },
      { groupStart: false },
      { groupStart: false },
      null,
      { groupStart: false },
      { groupStart: true },
      { groupStart: false },
      { groupStart: true },
    ]);
  });

  it('ticks: clock until saved, one tick saved, two once a bot message with content follows', () => {
    const user = { ...msg('u', 'user', 'a', text('pick')), saved: true as const };
    const pending = msg('p', 'bot', 'b', [{ type: 'pending' }]);
    const answer = msg('b', 'bot', 'b', text('answer'));
    expect(getTicks([msg('u', 'user', 'a', text('pick'))], 0)).toBe('pending');
    expect(getTicks([msg('u', 'user', 'a', text('pick')), answer], 0)).toBe('pending');
    expect(getTicks([user], 0)).toBe('saved');
    expect(getTicks([user, pending], 0)).toBe('saved');
    expect(getTicks([user, pending, answer], 0)).toBe('answered');
  });

  it('up to three choices are reply buttons, more a list', () => {
    expect([1, 3, 4, 10, 11].map(getChoiceLayout)).toEqual(['buttons', 'buttons', 'list', 'list', 'list']);
  });

});

describe('getChoicePicks', () => {
  const choices = (nodeId: string, ids: string[]) => [
    { type: 'choices' as const, nodeId, choices: ids.map((id) => ({ id, label: { key: id } })) },
  ];
  const pick = (id: string, nodeId: string, choiceId: string): ChatMessage => ({
    ...msg(id, 'user', nodeId, [{ type: 'text', text: { key: choiceId } }]),
    choiceId,
  });

  it('marks each pick on the latest earlier message of its menu that showed it', () => {
    const first = msg('m1', 'bot', 'menu', choices('menu', ['a', 'b']));
    const again = msg('m2', 'bot', 'menu', choices('menu', ['a']));
    const picks = getChoicePicks([first, pick('p1', 'menu', 'b'), again, pick('p2', 'menu', 'a'), pick('p3', 'menu', 'b')]);
    expect(picks.get('m1')).toBe('b');
    expect(picks.get('m2')).toBe('a');
  });

  it('keeps only the latest pick of a menu (W4: « Change answer », never two ticks)', () => {
    const menu = msg('m1', 'bot', 'menu', choices('menu', ['yes', 'no']));
    const picks = getChoicePicks([menu, pick('p1', 'menu', 'yes'), msg('b1', 'bot', 'pro'), pick('p2', 'menu', 'no')]);
    expect(picks.get('m1')).toBe('no');
    expect(picks.size).toBe(1);
  });

  it('a pick naming its menu message (menuMessageId) marks that copy, not the latest copy of the node', () => {
    const first = msg('m1', 'bot', 'menu', choices('menu', ['yes', 'no']));
    const second = msg('m2', 'bot', 'menu', choices('menu', ['yes', 'no']));
    const picks = getChoicePicks([
      first,
      { ...pick('p1', 'menu', 'yes'), menuMessageId: 'm1' },
      second,
      { ...pick('p2', 'menu', 'no'), menuMessageId: 'm1' },
    ]);
    expect(picks.get('m1')).toBe('no');
    expect(picks.has('m2')).toBe(false);
  });
});

describe('isWelcomeState', () => {
  const welcome = msg('w', 'bot', 'menu', [
    { type: 'text', text: { key: 'hi' } },
    { type: 'choices', nodeId: 'menu', choices: [{ id: 'a', label: { key: 'a' } }] },
  ]);

  it('holds before the visitor acts: nothing yet, or bot text and replies only', () => {
    expect(isWelcomeState([])).toBe(true);
    expect(isWelcomeState([msg('t', 'bot', 'hello', [{ type: 'text', text: { key: 'hello' } }]), welcome])).toBe(true);
  });

  it('ends with the first pick or typed message', () => {
    expect(isWelcomeState([welcome, { ...msg('p', 'user', 'menu'), choiceId: 'a' }])).toBe(false);
    expect(isWelcomeState([welcome, msg('u', 'user', 'menu', [{ type: 'userText', value: 'hey' }])])).toBe(false);
  });

  it('never for content the welcome cannot show', () => {
    expect(isWelcomeState([msg('k', 'bot', 'res', [{ type: 'cards', kind: 'product', items: [{}] }])])).toBe(false);
    expect(isWelcomeState([msg('e', 'bot', 'x', [{ type: 'error', text: { key: 'oops' } }])])).toBe(false);
  });
});

describe('transcriptFileName', () => {
  it('names the file after the title and the local day, never an internal id', () => {
    const at = new Date(2026, 11, 1, 10, 30).toISOString();
    expect(transcriptFileName('Assistante IA de So Hee', at, 'fr')).toBe(
      'assistante-ia-de-so-hee-2026-12-01.txt'
    );
    expect(transcriptFileName('Équipe « Café » !', at, 'fr')).toBe('équipe-café-2026-12-01.txt');
    expect(transcriptFileName('ショップ', at, 'ja')).toBe('ショップ-2026-12-01.txt');
    expect(transcriptFileName('***', at, 'en')).toBe('2026-12-01.txt');
  });
});

// Owner 2026-12-01: the chat's phone layout follows the framework breakpoint, not a private 40rem.

describe('COMPACT_QUERY', () => {
  it('is below the framework tablet breakpoint', () => {
    expect(COMPACT_QUERY).toBe(`(max-width: ${BREAKPOINT_THRESHOLDS.tablet - 1}px)`);
  });
});

describe('typing pace', () => {
  const tr = (text: { key: string }) => text.key;
  const text = (key: string): ChatMessage['outputs'] => [{ type: 'text', text: { key } }];
  const at = (id: string, actor: 'bot' | 'user', iso: string, outputs: ChatMessage['outputs']) => ({
    ...msg(id, actor, 'n', outputs),
    at: iso,
  });

  it('keeps a bot message between the min and max, by the length of its text', () => {
    expect(getPaceDelay(msg('a', 'bot', 'n', text('hi')), tr)).toBe(CHAT_PACE.minMs);
    expect(getPaceDelay(msg('b', 'bot', 'n', text('x'.repeat(100))), tr)).toBe(
      CHAT_PACE.baseMs + 100 * CHAT_PACE.perCharMs
    );
    expect(getPaceDelay(msg('c', 'bot', 'n', text('x'.repeat(1000))), tr)).toBe(CHAT_PACE.maxMs);
  });

  it('never delays the visitor, an action alone, a pending lookup or an error', () => {
    expect(getPaceDelay(msg('u', 'user', 'n', [{ type: 'userText', value: 'hello' }]), tr)).toBe(0);
    expect(getPaceDelay(msg('a', 'bot', 'n', [{ type: 'action', action: 'openCart' }]), tr)).toBe(0);
    expect(getPaceDelay(msg('p', 'bot', 'n', [{ type: 'pending' }]), tr)).toBe(0);
    expect(getPaceDelay(msg('e', 'bot', 'n', [{ type: 'error', text: { key: 'oops' } }]), tr)).toBe(0);
  });

  it('chains bot messages and counts work already done as typing time', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const messages = [
      at('u', 'user', '2026-01-01T00:00:00Z', [{ type: 'userText', value: 'hi' }]),
      at('b1', 'bot', '2026-01-01T00:00:00.010Z', text('a')),
      at('b2', 'bot', '2026-01-01T00:00:00.020Z', text('b')),
      // An AI answer that took 5 s: no extra wait.
      at('b3', 'bot', '2026-01-01T00:00:05Z', text('c')),
    ];
    const times = getRevealTimes(messages, (m) => (m.actor === 'user' ? 0 : 1000));
    expect(times).toEqual([t0, t0 + 1000, t0 + 2000, t0 + 5000]);
  });

  it('shows the prefix whose time has come, and the visitor message with all before it', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const messages = [
      at('b1', 'bot', '2026-01-01T00:00:00Z', text('a')),
      at('b2', 'bot', '2026-01-01T00:00:00Z', text('b')),
      at('u', 'user', '2026-01-01T00:00:00.500Z', [{ type: 'userText', value: 'hi' }]),
    ];
    const times = getRevealTimes(messages, () => 1000);
    expect(times).toEqual([t0 + 1000, t0 + 2000, t0 + 500]);
    expect(getShownCount(times.slice(0, 2), t0 + 1500)).toBe(1);
    expect(getShownCount(times.slice(0, 2), t0 + 400)).toBe(0);
    expect(getShownCount(times, t0 + 500)).toBe(3);
  });

  it('shows a message with an action at once, with all before it; the next waits from it', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const messages = [
      at('b1', 'bot', '2026-01-01T00:00:00Z', text('a')),
      at('act', 'bot', '2026-01-01T00:00:00Z', [
        ...text('opening the login'),
        { type: 'action', action: 'openLogin' },
      ]),
      at('b2', 'bot', '2026-01-01T00:00:00Z', text('c')),
    ];
    const times = getRevealTimes(messages, () => 1000);
    expect(times).toEqual([t0 + 1000, t0, t0 + 1000]);
    expect(getShownCount(times, t0)).toBe(2);
    expect(getShownCount(times, t0 + 1000)).toBe(3);
  });

  it('shows a restored conversation at once', () => {
    const messages = [
      at('b1', 'bot', '2025-06-01T10:00:00Z', text('a')),
      at('b2', 'bot', '2025-06-01T10:00:00Z', text('b')),
    ];
    const times = getRevealTimes(messages, () => CHAT_PACE.maxMs);
    expect(getShownCount(times, Date.now())).toBe(2);
  });
});
