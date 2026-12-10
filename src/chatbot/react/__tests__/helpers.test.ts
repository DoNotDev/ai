import { describe, expect, it } from 'vitest';
import { BREAKPOINT_THRESHOLDS } from '@donotdev/core';
import type { ChatMessage } from '@donotdev/core';

import {
  CHAT_PACE,
  COMPACT_QUERY,
  buildTranscript,
  getAnnouncement,
  getChoicePicks,
  getMessageLayouts,
  getPaceDelay,
  getRevealTimes,
  getShownCount,
  getTicks,
  splitLinks,
  textsOf,
  transcriptFileName,
} from '../helpers';

const msg = (
  id: string,
  actor: 'bot' | 'user',
  over: Partial<ChatMessage> = {}
): ChatMessage => ({ id, actor, at: '2026-01-01T00:00:00Z', ...over });

describe('textsOf', () => {
  it("the message's text, then its content's; empty ones left out", () => {
    expect(textsOf(msg('a', 'bot', { text: 'Hi', content: { text: 'Here' } }))).toEqual(['Hi', 'Here']);
    expect(textsOf(msg('b', 'bot', { text: '', content: { cards: { kind: 'p', items: [] } } }))).toEqual([]);
  });
});

describe('getAnnouncement', () => {
  const messages = [msg('u', 'user', { text: 'hi' }), msg('b1', 'bot', { text: 'one' }), msg('b2', 'bot', { text: 'two' })];

  it('announces the bot texts since the last visitor message', () => {
    expect(getAnnouncement(messages, false)).toEqual({ id: 'b2', texts: ['one', 'two'] });
  });

  it('is silent while the bot types or when the visitor spoke last', () => {
    expect(getAnnouncement(messages, true)).toBeNull();
    expect(getAnnouncement(messages.slice(0, 1), false)).toBeNull();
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
  const labels = { botName: 'Bot', youName: 'You', results: (n: number) => `${n} results`, time: () => '10:00' };

  it('one line per text, press and typed message, a count line per result list', () => {
    const messages: ChatMessage[] = [
      msg('1', 'bot', { text: 'Hi' }),
      msg('2', 'user', { text: 'dry skin' }),
      msg('3', 'bot', { content: { text: 'Found', cards: { kind: 'product', items: [{}, {}] } } }),
      msg('4', 'bot', { actions: [{ name: 'openCart' }] }),
    ];
    expect(buildTranscript(messages, labels).split('\n')).toEqual([
      '[10:00] Bot: Hi',
      '[10:00] You: dry skin',
      '[10:00] Bot: Found',
      '[10:00] Bot: 2 results',
    ]);
  });
});

describe('WhatsApp transcript layout', () => {
  it('groups consecutive messages of one sender; buttons alone are a menu, an empty message nothing', () => {
    const messages = [
      msg('1', 'bot', { text: 'hi' }),
      msg('2', 'bot', { text: 'menu' }),
      // Nothing to show: no layout, the group goes on through it.
      msg('3', 'bot', {}),
      msg('4', 'bot', { actions: [{ name: 'contact' }] }),
      msg('5', 'user', { text: 'pick' }),
      msg('6', 'user', { text: 'typed' }),
      msg('7', 'bot', { error: 'network' }),
    ];
    expect(getMessageLayouts(messages)).toEqual([
      { groupStart: true },
      { groupStart: false },
      null,
      { groupStart: false },
      { groupStart: true },
      { groupStart: false },
      { groupStart: true },
    ]);
  });

  it("a completed write's result shows (« Anything else? ») even without a text or buttons of its own", () => {
    expect(getMessageLayouts([msg('w', 'bot', { followUp: true })])).toEqual([{ groupStart: true }]);
  });

  it('a live part shows (a summary, a step, buttons on offer), even without a text of its own', () => {
    expect(getMessageLayouts([msg('s', 'bot', { live: { summary: [], cancel: true } })])).toEqual([
      { groupStart: true },
    ]);
  });

  it('ticks: clock until the server logged it (seq), one tick, two once a shown bot message follows', () => {
    const user = msg('u', 'user', { text: 'pick' });
    const saved = msg('u', 'user', { text: 'pick', seq: 3 });
    expect(getTicks([user], 0)).toBe('pending');
    expect(getTicks([user, msg('b', 'bot', { text: 'answer' })], 0)).toBe('pending');
    expect(getTicks([saved], 0)).toBe('saved');
    expect(getTicks([saved, msg('n', 'bot', {})], 0)).toBe('saved');
    expect(getTicks([saved, msg('a', 'bot', { actions: [{ name: 'x' }] })], 0)).toBe('answered');
    expect(getTicks([saved, msg('b', 'bot', { text: 'answer' })], 0)).toBe('answered');
  });

  it("picks: each answered menu's latest press, by the menu's message id", () => {
    const picks = getChoicePicks([
      msg('m', 'bot', { text: 'menu', actions: [{ name: 'a' }, { name: 'b' }] }),
      msg('p1', 'user', { text: 'A', pressed: { messageId: 'm', index: 0 } }),
      msg('t', 'user', { text: 'typed' }),
      msg('p2', 'user', { text: 'B', pressed: { messageId: 'm', index: 1 } }),
    ]);
    expect([...picks]).toEqual([['m', { index: 1, messageId: 'p2' }]]);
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
  const at = (id: string, actor: 'bot' | 'user', iso: string, over: Partial<ChatMessage> = {}) =>
    msg(id, actor, { at: iso, ...over });

  it('keeps a bot message between the min and max, by the length of its text', () => {
    expect(getPaceDelay(msg('a', 'bot', { text: 'hi' }))).toBe(CHAT_PACE.minMs);
    expect(getPaceDelay(msg('b', 'bot', { text: 'x'.repeat(100) }))).toBe(
      CHAT_PACE.baseMs + 100 * CHAT_PACE.perCharMs
    );
    expect(getPaceDelay(msg('c', 'bot', { text: 'x'.repeat(1000) }))).toBe(CHAT_PACE.maxMs);
  });

  it('never delays the visitor, an empty message or an error; buttons alone wait the minimum', () => {
    expect(getPaceDelay(msg('u', 'user', { text: 'hello' }))).toBe(0);
    expect(getPaceDelay(msg('n', 'bot', {}))).toBe(0);
    expect(getPaceDelay(msg('e', 'bot', { error: 'network' }))).toBe(0);
    expect(getPaceDelay(msg('a', 'bot', { actions: [{ name: 'openCart' }] }))).toBe(CHAT_PACE.minMs);
  });

  it('chains bot messages and counts work already done as typing time', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const messages = [
      at('u', 'user', '2026-01-01T00:00:00Z', { text: 'hi' }),
      at('b1', 'bot', '2026-01-01T00:00:00.010Z', { text: 'a' }),
      at('b2', 'bot', '2026-01-01T00:00:00.020Z', { text: 'b' }),
      // An AI answer that took 5 s: no extra wait.
      at('b3', 'bot', '2026-01-01T00:00:05Z', { text: 'c' }),
    ];
    const times = getRevealTimes(messages, (m) => (m.actor === 'user' ? 0 : 1000));
    expect(times).toEqual([t0, t0 + 1000, t0 + 2000, t0 + 5000]);
  });

  it("the launcher's hint shows at once; the welcome after it is typed (W8)", () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const messages = [
      at('h', 'bot', '2026-01-01T00:00:00Z', { text: 'Need help?', hint: true }),
      // the list answered 300 ms after the open
      at('w', 'bot', '2026-01-01T00:00:00.300Z', { text: 'Hello' }),
    ];
    expect(getRevealTimes(messages, () => 1000)).toEqual([t0, t0 + 1000]);
  });

  it('shows the prefix whose time has come, and the visitor message with all before it', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const messages = [
      at('b1', 'bot', '2026-01-01T00:00:00Z', { text: 'a' }),
      at('b2', 'bot', '2026-01-01T00:00:00Z', { text: 'b' }),
      at('u', 'user', '2026-01-01T00:00:00.500Z', { text: 'hi' }),
    ];
    const times = getRevealTimes(messages, () => 1000);
    expect(times).toEqual([t0 + 1000, t0 + 2000, t0 + 500]);
    expect(getShownCount(times.slice(0, 2), t0 + 1500)).toBe(1);
    expect(getShownCount(times.slice(0, 2), t0 + 400)).toBe(0);
    expect(getShownCount(times, t0 + 500)).toBe(3);
  });

  it('shows a restored conversation at once', () => {
    const messages = [
      at('b1', 'bot', '2025-06-01T10:00:00Z', { text: 'a' }),
      at('b2', 'bot', '2025-06-01T10:00:00Z', { text: 'b' }),
    ];
    const times = getRevealTimes(messages, () => CHAT_PACE.maxMs);
    expect(getShownCount(times, Date.now())).toBe(2);
  });
});
