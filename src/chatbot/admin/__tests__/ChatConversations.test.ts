// packages/features/ai/src/chatbot/admin/__tests__/ChatConversations.test.ts
// The admin conversation view shows each stored turn verbatim, as the visitor saw it, whatever
// the tree became; a turn stored before 2026-12-08 (no rendered text) reads "no longer available".

import { describe, expect, it } from 'vitest';

import { parseChatStoredTurn } from '../../stored';
import { describeChatTurn } from '../ChatConversations';

/** A turn row as the CRUD list returns it. */
const row = (over: Record<string, unknown>) => ({
  conversationId: 'c1',
  tenantId: 'shop',
  seq: 1,
  at: '2026-12-08T10:00:00.000Z',
  channel: 'web',
  actor: 'bot',
  nodeId: 'menu',
  level: 'L0',
  createdById: null,
  ...over,
});

/** The current texts: the tree was reworded since these turns. */
const t = (key: string, params: Record<string, unknown> = {}) =>
  Object.keys(params).length > 0 ? `${key}(${Object.values(params).join(',')})` : `now:${key}`;

describe('describeChatTurn (admin conversation view)', () => {
  it('a bot turn: its lines and replies as shown then', () => {
    const turn = parseChatStoredTurn(
      row({
        outputs: [
          { type: 'text', text: { key: 'hi', rendered: 'Hello Ana' } },
          {
            type: 'choices',
            nodeId: 'menu',
            choices: [
              { id: 'a', label: { key: 'a', rendered: 'Yes' } },
              { id: 'b', label: { key: 'b', rendered: 'No' } },
            ],
          },
          { type: 'action', action: 'openCart' },
        ],
      })
    );
    expect(describeChatTurn(turn, t)).toBe('Hello Ana · Yes · No');
  });

  it('a generate step: the generated text verbatim; a refused one marked (never shown to the visitor)', () => {
    const shown = parseChatStoredTurn(
      row({
        nodeId: 'answer',
        level: 'L3',
        outputs: [{ type: 'text', text: { key: 'ai:chatbot.generated', rendered: 'We ship in 48 hours.' } }],
      })
    );
    expect(describeChatTurn(shown, t)).toBe('We ship in 48 hours.');
    const refused = parseChatStoredTurn(
      row({ nodeId: 'answer', level: 'L3', outputs: [], input: { refused: 'Free shipping forever!' } })
    );
    expect(describeChatTurn(refused, t)).toBe('chatbotAdmin.input.refused(Free shipping forever!)');
  });

  it('a pick: the label tapped as shown then; a typed text as typed', () => {
    const pick = parseChatStoredTurn(
      row({
        actor: 'user',
        input: { choiceId: 'a' },
        outputs: [{ type: 'text', text: { key: 'a', rendered: 'Yes' } }],
      })
    );
    expect(describeChatTurn(pick, t)).toBe('chatbotAdmin.input.choice(Yes)');
    const typed = parseChatStoredTurn(
      row({ actor: 'user', input: { text: 'dry skin' }, outputs: [{ type: 'userText', value: 'dry skin' }] })
    );
    expect(describeChatTurn(typed, t)).toBe('dry skin');
  });

  it("a typed message shows how the router read it: the target's id and Jev's confidence", () => {
    const typed = (text: string, route: Record<string, unknown>) =>
      parseChatStoredTurn(
        row({ actor: 'user', input: { text, route }, outputs: [{ type: 'userText', value: text }] })
      );
    expect(describeChatTurn(typed('salut ça va', { target: 'intent:greeting', confidence: 0.94 }), t)).toBe(
      'salut ça va → greeting (0.94)'
    );
    expect(describeChatTurn(typed('où est ma commande', { target: 'choice:start:orders', confidence: 0.8 }), t)).toBe(
      'où est ma commande → orders (0.80)'
    );
    expect(describeChatTurn(typed('qsdf', { target: 'unclear', confidence: 0.97 }), t)).toBe('qsdf → unclear (0.97)');
    expect(describeChatTurn(typed('again', { target: 'blocked', confidence: null }), t)).toBe('again → blocked');
  });

  it('a turn stored without its rendered text reads "no longer available", never today’s wording', () => {
    const turn = parseChatStoredTurn(row({ outputs: [{ type: 'text', text: { key: 'hi' } }] }));
    expect(describeChatTurn(turn, t)).toBe('now:ai:chatbot.history.unavailable');
  });
});
