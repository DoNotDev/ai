import { describe, expect, it } from 'vitest';

import type { ChatTree } from '@donotdev/core';

import { CHAT_STAYING_NODES } from '../engine';
import {
  CHAT_HISTORY_UNAVAILABLE,
  chatConversationFromTurns,
  chatMessagesFromTurns,
  renderChatOutputs,
  storedChatOutputs,
} from '../history';
import type { ChatHistoryTurn } from '../history';

const turn = (seq: number, over: Partial<ChatHistoryTurn>): ChatHistoryTurn => ({
  conversationId: 'v1',
  seq,
  at: `2026-12-01T10:00:0${seq}.000Z`,
  actor: 'bot',
  nodeId: 'n',
  ...over,
});

describe('chatMessagesFromTurns', () => {
  it('bot outputs, picks and typed texts as messages, oldest first; ratings and forms draw nothing', () => {
    const messages = chatMessagesFromTurns(
      [
        turn(3, { actor: 'user', nodeId: 'menu', input: { choiceId: 'a' }, outputs: [{ type: 'text', text: { key: 'a' } }] }),
        turn(1, { outputs: [{ type: 'text', text: { key: 'hello' } }, { type: 'pending' }] }),
        turn(2, {
          nodeId: 'menu',
          outputs: [
            { type: 'text', text: { key: 'pick' } },
            { type: 'choices', nodeId: 'menu', choices: [{ id: 'a', label: { key: 'a' } }] },
          ],
        }),
        turn(4, { actor: 'user', input: { text: 'dry skin' } }),
        turn(5, { actor: 'user', input: { rating: 'up', ratedSeq: 2 } }),
        turn(6, { actor: 'user', input: { answers: { q: 'x' } } }),
        turn(7, { outputs: [{ type: 'action', action: 'openCart' }] }),
      ]
    );
    expect(messages.map((m) => [m.id, m.actor, m.choiceId ?? null])).toEqual([
      ['turn:v1:1', 'bot', null],
      ['turn:v1:2', 'bot', null],
      ['turn:v1:3', 'user', 'a'],
      ['turn:v1:4', 'user', null],
    ]);
    expect(messages.filter((m) => m.actor === 'user').every((m) => m.saved === true)).toBe(true);
    expect(messages.map((m) => [m.conversationId, m.seq])).toEqual([['v1', 1], ['v1', 2], ['v1', 3], ['v1', 4]]);
    expect(messages[0]?.outputs).toEqual([{ type: 'text', text: { key: 'hello' } }]);
    // The rated answer carries its latest rating (turn 5 rated seq 2).
    expect(messages[1]?.rating).toBe('up');
    expect(messages[0]).not.toHaveProperty('rating');
    expect(messages[3]?.outputs).toEqual([{ type: 'userText', value: 'dry skin' }]);
  });

  it('stored verbatim: each displayed text gets what the visitor saw, ids and other outputs as they are', () => {
    const translate = (text: { key: string; rendered?: string }) => text.rendered ?? `${text.key}!`;
    expect(
      renderChatOutputs(
        [
          { type: 'text', text: { key: 'hello', params: { n: 2 } } },
          { type: 'error', text: { key: 'oops' } },
          { type: 'pending', text: { key: 'wait' } },
          { type: 'pending' },
          // A reply of a stored menu keeps the label it showed.
          { type: 'choices', nodeId: 'n', choices: [{ id: 'a', label: { key: 'a' } }, { id: 'b', label: { key: 'b', rendered: 'Before' } }] },
          { type: 'userText', value: 'dry skin' },
          { type: 'cards', kind: 'product', items: [{ id: 'p1' }] },
          { type: 'action', action: 'openCart' },
        ],
        translate
      )
    ).toEqual([
      { type: 'text', text: { key: 'hello', params: { n: 2 }, rendered: 'hello!' } },
      { type: 'error', text: { key: 'oops', rendered: 'oops!' } },
      { type: 'pending', text: { key: 'wait', rendered: 'wait!' } },
      { type: 'pending' },
      {
        type: 'choices',
        nodeId: 'n',
        choices: [
          { id: 'a', label: { key: 'a', rendered: 'a!' } },
          { id: 'b', label: { key: 'b', rendered: 'Before' } },
        ],
      },
      { type: 'userText', value: 'dry skin' },
      { type: 'cards', kind: 'product', items: [{ id: 'p1' }] },
      { type: 'action', action: 'openCart' },
    ]);
  });

  it('read verbatim: a stored text shows what was rendered; one stored without it shows "no longer available"', () => {
    expect(
      storedChatOutputs([
        { type: 'text', text: { key: 'hello', rendered: 'Hello Ana' } },
        { type: 'text', text: { key: 'ai:chatbot.recovery.text' } },
        { type: 'choices', nodeId: 'n', choices: [{ id: 'a', label: { key: 'a', rendered: 'Yes' } }, { id: 'b', label: { key: 'b' } }] },
        { type: 'userText', value: 'dry skin' },
      ])
    ).toEqual([
      { type: 'text', text: { key: 'hello', rendered: 'Hello Ana' } },
      { type: 'text', text: CHAT_HISTORY_UNAVAILABLE },
      {
        type: 'choices',
        nodeId: 'n',
        choices: [
          { id: 'a', label: { key: 'a', rendered: 'Yes' } },
          { id: 'b', label: CHAT_HISTORY_UNAVAILABLE },
        ],
      },
      { type: 'userText', value: 'dry skin' },
    ]);
  });

  it("a rating given in a later conversation lands on the earlier conversation's answer; a cleared one shows none", () => {
    const messages = chatMessagesFromTurns(
      [
        turn(1, { outputs: [{ type: 'text', text: { key: 'hello' } }] }),
        turn(2, { outputs: [{ type: 'text', text: { key: 'a' } }] }),
        turn(1, {
          conversationId: 'v2',
          at: '2026-12-02T10:00:00.000Z',
          actor: 'user',
          input: { rating: 'down', ratedSeq: 1, ratedConversationId: 'v1' },
        }),
        turn(3, { actor: 'user', input: { rating: 'up', ratedSeq: 2 } }),
        turn(4, { actor: 'user', input: { rating: null, ratedSeq: 2 } }),
      ]
    );
    expect(messages.map((m) => [m.id, m.rating ?? null])).toEqual([
      ['turn:v1:1', 'down'],
      ['turn:v1:2', null],
    ]);
  });

});

describe('chatConversationFromTurns', () => {
  const tree: ChatTree = {
    version: 1,
    welcome: { public: 'hi' },
    nodes: {
      hi: { kind: 'menu', text: { key: 'hi' }, choices: [{ id: 'mail', label: { key: 'mail' }, next: 'ask' }] },
      ask: { kind: 'prompt', text: { key: 'ask' }, answer: 'email', next: 'done' },
      done: { kind: 'message', text: { key: 'done' } },
      find: { kind: 'propose', source: 'products', text: { key: 'find' }, results: { key: 'r' } },
    },
  } as unknown as ChatTree;
  const t = (seq: number, over: Partial<ChatHistoryTurn>): ChatHistoryTurn =>
    turn(seq, { conversationId: 'c1', ...over });

  it('rebuilds messages, current step, answers, visited, typed count, ratings and the next seq', () => {
    const conversation = chatConversationFromTurns(
      [
        t(5, { actor: 'user', nodeId: 'ask', input: { text: 'a@b.c', answers: { email: 'a@b.c' } } }),
        t(1, { nodeId: 'hi', outputs: [{ type: 'text', text: { key: 'hi' } }, { type: 'choices', nodeId: 'hi', choices: [{ id: 'mail', label: { key: 'mail' } }] }] }),
        t(2, { actor: 'user', nodeId: 'hi', input: { text: 'hello?' }, outputs: [{ type: 'userText', value: 'hello?' }] }),
        t(3, { nodeId: '@outOfScope', outputs: [{ type: 'text', text: { key: 'ai:chatbot.replies.outOfScope' } }] }),
        t(4, { nodeId: 'ask', outputs: [{ type: 'text', text: { key: 'ask' } }] }),
        t(6, { nodeId: 'done', outputs: [{ type: 'text', text: { key: 'done' } }] }),
        t(7, { actor: 'user', nodeId: 'done', input: { rating: 'down', ratedSeq: 6 } }),
        t(8, { actor: 'user', nodeId: 'hi', input: { rating: 'up', ratedSeq: 1 } }),
        t(9, { actor: 'user', nodeId: 'hi', input: { rating: null, ratedSeq: 1 } }),
      ],
      tree
    );
    expect(conversation.conversationId).toBe('c1');
    expect(conversation.seq).toBe(9);
    expect(conversation.currentNodeId).toBe('done');
    expect(conversation.answers).toEqual({ ask: { email: 'a@b.c' } });
    expect([...conversation.visited].sort()).toEqual(['@outOfScope', 'ask', 'done', 'hi']);
    // "hello?" was typed at a menu (counts); the prompt's answer does not.
    expect(conversation.typed).toBe(1);
    expect(conversation.ratings).toEqual({ 'turn:c1:6': 'down' });
    expect(conversation.messages.every((m) => m.rating === undefined)).toBe(true);
    expect(conversation.messages.map((m) => m.id)).toEqual([
      'turn:c1:1',
      'turn:c1:2',
      'turn:c1:3',
      'turn:c1:4',
      'turn:c1:5',
      'turn:c1:6',
    ]);
  });

  it('a typed reply (out of scope, unclear, goodbye, thanks, isAI, joke, contact, abuse, blocked, a knowledge answer) never moves the current step', () => {
    for (const nodeId of CHAT_STAYING_NODES) {
      const conversation = chatConversationFromTurns(
        [
          t(1, { nodeId: 'hi', outputs: [{ type: 'text', text: { key: 'hi' } }] }),
          t(2, { actor: 'user', nodeId: 'hi', input: { text: 'idiot' } }),
          t(3, { nodeId, outputs: [{ type: 'text', text: { key: 'ai:chatbot.abuse.text' } }] }),
        ],
        tree
      );
      expect(conversation.currentNodeId).toBe('hi');
    }
    expect([...CHAT_STAYING_NODES].sort()).toEqual(
      ['@abuse', '@action:@contact', '@blocked', '@faq', '@goodbye', '@isAI', '@joke', '@outOfScope', '@thanks', '@unclear']
    );
  });

  it("a propose step keeps its first and latest descriptions it answered; an off-topic text is typed", () => {
    const conversation = chatConversationFromTurns(
      [
        t(1, { nodeId: 'find', outputs: [{ type: 'text', text: { key: 'find' } }] }),
        t(2, { actor: 'user', nodeId: 'find', input: { text: 'dry skin' } }),
        t(3, { nodeId: 'find', outputs: [{ type: 'text', text: { key: 'r' } }] }),
        t(4, { actor: 'user', nodeId: 'find', input: { text: 'for winter' } }),
        t(5, { nodeId: 'find', outputs: [{ type: 'text', text: { key: 'r' } }] }),
        t(6, { actor: 'user', nodeId: 'find', input: { text: 'my order?' } }),
        t(7, { nodeId: 'done', outputs: [{ type: 'text', text: { key: 'done' } }] }),
      ],
      tree
    );
    expect(conversation.answers).toEqual({ find: { first: 'dry skin', latest: 'for winter' } });
    expect(conversation.typed).toBe(0);
    expect(conversation.currentNodeId).toBe('done');
  });

  it('throws on no turn or on turns of two conversations', () => {
    expect(() => chatConversationFromTurns([], tree)).toThrow('no turn');
    expect(() =>
      chatConversationFromTurns([t(1, {}), t(2, { conversationId: 'c2' })], tree)
    ).toThrow('more than one conversation');
  });
});
