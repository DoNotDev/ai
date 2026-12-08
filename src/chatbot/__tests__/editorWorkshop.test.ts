import { describe, expect, it } from 'vitest';
import type { ChatTreeDocument } from '@donotdev/core';

import { createEmptyChatTreeDocument } from '../document';
import { setChatText } from '../editor/edits';
import {
  addChatWorkshopCard,
  createChatWorkshopRoot,
  freeChatWorkshopId,
  getChatWorkshopCommand,
  getChatWorkshopNeighbour,
  getChatWorkshopTree,
  layoutChatWorkshop,
  linkChatWorkshopGoTo,
  listChatWorkshopToFinish,
  moveChatWorkshopCard,
  removeChatWorkshopCard,
  setChatWorkshopKind,
} from '../editor/workshop';
import type { ChatWorkshopCommand } from '../editor/workshop';
import { validateTree } from '../validateTree';

const GREETING = "Hi, I'm Acme's bot. What can I do for you?";

/** A workshop started on an empty bot: the root card. */
const started = () =>
  createChatWorkshopRoot(createEmptyChatTreeDocument('acme'), 'en', GREETING);

/** Adds a card and writes its title, as typing on it does. */
function add(
  document: ChatTreeDocument,
  cardId: string,
  place: 'child' | 'sibling',
  title: string
): { document: ChatTreeDocument; id: string } {
  const id = freeChatWorkshopId(document);
  const added = addChatWorkshopCard(document, cardId, place, id);
  const key = getChatWorkshopTree(added.tree).cards[id]?.titleKey ?? '';
  return { document: setChatText(added, null, 'en', key, title).document, id };
}

/** Root → Orders (Track, Return), Opening hours, Contact. */
function workshop() {
  let doc = started();
  const orders = add(doc, 'start', 'child', 'Orders');
  doc = orders.document;
  const hours = add(doc, orders.id, 'sibling', 'Opening hours');
  doc = hours.document;
  const contact = add(doc, hours.id, 'sibling', 'Contact');
  doc = contact.document;
  const track = add(doc, orders.id, 'child', 'Track my order');
  doc = track.document;
  const ret = add(doc, track.id, 'sibling', 'Return');
  doc = ret.document;
  return {
    doc,
    ids: {
      orders: orders.id,
      hours: hours.id,
      contact: contact.id,
      track: track.id,
      ret: ret.id,
    },
  };
}

const title = (doc: ChatTreeDocument, cardId: string) => {
  const key = getChatWorkshopTree(doc.tree).cards[cardId]?.titleKey;
  return key ? doc.messages.en?.[key] : undefined;
};

describe('workshop root card', () => {
  it('starts an empty bot with one root card: the greeting, as the only start point', () => {
    const doc = started();
    expect(doc.tree.welcome).toEqual({ public: 'start' });
    expect(doc.tree.nodes.start).toEqual({
      kind: 'menu',
      text: { key: 'start.text' },
      choices: [],
    });
    expect(doc.messages.en?.['start.text']).toBe(GREETING);
    const tree = getChatWorkshopTree(doc.tree);
    expect(tree.tops).toEqual(['start']);
    expect(tree.cards.start?.kind).toBeNull();
    expect(title(doc, 'start')).toBe(GREETING);
  });

  it('leaves a tree that already has a start point as is', () => {
    const doc = started();
    expect(createChatWorkshopRoot(doc, 'en', 'other')).toBe(doc);
  });
});

describe('Enter / Tab creation', () => {
  it('Tab adds a child (a button of the parent owned by the new card), Enter a sibling right after', () => {
    const { doc, ids } = workshop();
    const tree = getChatWorkshopTree(doc.tree);
    expect(tree.cards.start?.children).toEqual([ids.orders, ids.hours, ids.contact]);
    expect(tree.cards[ids.orders]?.children).toEqual([ids.track, ids.ret]);
    expect(tree.cards[ids.track]?.depth).toBe(2);
    // The button id is the node id: the button owns the card.
    const root = doc.tree.nodes.start;
    expect(root?.kind === 'menu' && root.choices[0]).toEqual({
      id: ids.orders,
      label: { key: `${ids.orders}.label` },
      next: ids.orders,
    });
    expect(title(doc, ids.track)).toBe('Track my order');
  });

  it('inserts a sibling right after the card, not at the end', () => {
    const { doc, ids } = workshop();
    const between = add(doc, ids.orders, 'sibling', 'Products');
    expect(getChatWorkshopTree(between.document.tree).cards.start?.children).toEqual([
      ids.orders,
      between.id,
      ids.hours,
      ids.contact,
    ]);
  });

  it('refuses a sibling of the root card, a child of a card with a kind or of a GoTo', () => {
    const { doc, ids } = workshop();
    expect(() => addChatWorkshopCard(doc, 'start', 'sibling', 'x')).toThrow();
    const fixed = setChatWorkshopKind(doc, ids.hours, 'fixed');
    expect(() => addChatWorkshopCard(fixed, ids.hours, 'child', 'x')).toThrow();
    const linked = linkChatWorkshopGoTo(doc, ids.contact, 'start');
    const goto = getChatWorkshopTree(linked.tree).cards.start?.children[2] ?? '';
    expect(() => addChatWorkshopCard(linked, goto, 'child', 'x')).toThrow();
  });

  it('gives fresh ids, never a node id nor a button id already used', () => {
    const { doc, ids } = workshop();
    const linked = linkChatWorkshopGoTo(doc, ids.contact, 'start');
    // The jump button keeps the old card's id: the next card must not reuse it.
    expect(freeChatWorkshopId(linked)).not.toBe(ids.contact);
  });
});

describe('kind hotkeys (engine mapping)', () => {
  it('maps Fixed to message, LLM to resolve (L3, on error = root card), Exit to action', () => {
    const { doc, ids } = workshop();
    let next = setChatWorkshopKind(doc, ids.hours, 'fixed');
    next = setChatWorkshopKind(next, ids.track, 'llm', { resolver: 'answer' });
    next = setChatWorkshopKind(next, ids.ret, 'exit', { action: 'contact' });
    expect(next.tree.nodes[ids.hours]).toEqual({
      kind: 'message',
      text: { key: `${ids.hours}.text` },
    });
    expect(next.tree.nodes[ids.track]).toEqual({
      kind: 'resolve',
      resolver: 'answer',
      level: 'L3',
      onError: 'start',
    });
    expect(next.tree.nodes[ids.ret]).toEqual({ kind: 'action', action: 'contact' });
    const cards = getChatWorkshopTree(next.tree).cards;
    expect(cards[ids.hours]?.kind).toBe('fixed');
    expect(cards[ids.track]?.kind).toBe('llm');
    expect(cards[ids.ret]?.kind).toBe('exit');
    // The title stays the button label.
    expect(title(next, ids.hours)).toBe('Opening hours');
  });

  it('no kind again gives back an empty card; the same kind twice changes nothing', () => {
    const { doc, ids } = workshop();
    const fixed = setChatWorkshopKind(doc, ids.hours, 'fixed');
    expect(setChatWorkshopKind(fixed, ids.hours, 'fixed')).toBe(fixed);
    const cleared = setChatWorkshopKind(fixed, ids.hours, null);
    expect(cleared.tree.nodes[ids.hours]).toEqual({ kind: 'menu', choices: [] });
  });

  it('refuses a kind on the root card and on a card with children', () => {
    const { doc, ids } = workshop();
    expect(() => setChatWorkshopKind(doc, 'start', 'fixed')).toThrow();
    expect(() => setChatWorkshopKind(doc, ids.orders, 'exit')).toThrow();
  });

  it('a card with no kind and children is a menu whose buttons lead to its children', () => {
    const { doc, ids } = workshop();
    const orders = doc.tree.nodes[ids.orders];
    expect(orders?.kind).toBe('menu');
    expect(orders?.kind === 'menu' && orders.choices.map((c) => c.next)).toEqual([
      ids.track,
      ids.ret,
    ]);
  });
});

describe('GoTo', () => {
  it('turns a card into a button jumping to an existing card, drawn as a GoTo card', () => {
    const { doc, ids } = workshop();
    const linked = linkChatWorkshopGoTo(doc, ids.ret, ids.contact);
    expect(linked.tree.nodes[ids.ret]).toBeUndefined();
    const orders = linked.tree.nodes[ids.orders];
    expect(orders?.kind === 'menu' && orders.choices[1]).toEqual({
      id: ids.ret,
      label: { key: `${ids.ret}.label` },
      next: ids.contact,
    });
    const tree = getChatWorkshopTree(linked.tree);
    const gotoId = tree.cards[ids.orders]?.children[1] ?? '';
    expect(tree.cards[gotoId]).toMatchObject({
      kind: 'goto',
      target: ids.contact,
      choiceId: ids.ret,
      parentId: ids.orders,
    });
    // The target keeps its own place (the owning button), whatever the traversal order.
    expect(tree.cards[ids.contact]?.parentId).toBe('start');
    expect(linked.messages.en?.[`${ids.ret}.label`]).toBe('Return');
  });

  it('jumps to a level (a card with children, the root card) and retargets a GoTo', () => {
    const { doc, ids } = workshop();
    const linked = linkChatWorkshopGoTo(doc, ids.ret, 'start');
    const gotoId = getChatWorkshopTree(linked.tree).cards[ids.orders]?.children[1] ?? '';
    const retargeted = linkChatWorkshopGoTo(linked, gotoId, ids.orders);
    expect(getChatWorkshopTree(retargeted.tree).cards[gotoId]?.target).toBe(ids.orders);
  });

  it('refuses the root card, a card with children, a jump to itself, a card other buttons jump to', () => {
    const { doc, ids } = workshop();
    expect(() => linkChatWorkshopGoTo(doc, 'start', ids.orders)).toThrow();
    expect(() => linkChatWorkshopGoTo(doc, ids.orders, 'start')).toThrow();
    expect(() => linkChatWorkshopGoTo(doc, ids.ret, ids.ret)).toThrow();
    const linked = linkChatWorkshopGoTo(doc, ids.ret, ids.contact);
    expect(() => linkChatWorkshopGoTo(linked, ids.contact, 'start')).toThrow();
  });
});

describe('re-parent and delete', () => {
  it('moves a card (and its branch) to the end of another card with no kind', () => {
    const { doc, ids } = workshop();
    const moved = moveChatWorkshopCard(doc, ids.orders, ids.contact);
    const tree = getChatWorkshopTree(moved.tree);
    expect(tree.cards.start?.children).toEqual([ids.hours, ids.contact]);
    expect(tree.cards[ids.contact]?.children).toEqual([ids.orders]);
    expect(tree.cards[ids.track]?.depth).toBe(3);
    expect(title(moved, ids.orders)).toBe('Orders');
  });

  it('refuses a move into its own branch, onto a card with a kind, of the root card', () => {
    const { doc, ids } = workshop();
    expect(() => moveChatWorkshopCard(doc, ids.orders, ids.track)).toThrow();
    const fixed = setChatWorkshopKind(doc, ids.hours, 'fixed');
    expect(() => moveChatWorkshopCard(fixed, ids.contact, ids.hours)).toThrow();
    expect(() => moveChatWorkshopCard(doc, 'start', ids.orders)).toThrow();
    expect(moveChatWorkshopCard(doc, ids.track, ids.orders)).toBe(doc);
  });

  it('removes a card with its branch, the buttons jumping into it and their texts', () => {
    const { doc, ids } = workshop();
    const linked = linkChatWorkshopGoTo(doc, ids.contact, ids.track);
    const removed = removeChatWorkshopCard(linked, ids.orders);
    expect(removed.tree.nodes[ids.orders]).toBeUndefined();
    expect(removed.tree.nodes[ids.track]).toBeUndefined();
    expect(removed.tree.nodes[ids.ret]).toBeUndefined();
    expect(getChatWorkshopTree(removed.tree).cards.start?.children).toEqual([ids.hours]);
    expect(removed.messages.en?.[`${ids.orders}.label`]).toBeUndefined();
    expect(removed.messages.en?.[`${ids.contact}.label`]).toBeUndefined();
    expect(removed.messages.en?.[`${ids.hours}.label`]).toBe('Opening hours');
  });

  it('removes a GoTo card alone, never the root card', () => {
    const { doc, ids } = workshop();
    const linked = linkChatWorkshopGoTo(doc, ids.ret, 'start');
    const gotoId = getChatWorkshopTree(linked.tree).cards[ids.orders]?.children[1] ?? '';
    const removed = removeChatWorkshopCard(linked, gotoId);
    expect(getChatWorkshopTree(removed.tree).cards[ids.orders]?.children).toEqual([ids.track]);
    expect(removed.tree.nodes.start).toBeDefined();
    expect(() => removeChatWorkshopCard(doc, 'start')).toThrow();
  });
});

describe('layout', () => {
  it('lays cards left to right by depth, each parent centred on its children, deterministic', () => {
    const { doc, ids } = workshop();
    const tree = getChatWorkshopTree(doc.tree);
    const options = { cardWidth: 300, gapX: 100, gapY: 20, cardHeight: () => 100 };
    const positions = layoutChatWorkshop(tree, options);
    expect(layoutChatWorkshop(getChatWorkshopTree(doc.tree), options)).toEqual(positions);
    expect(positions.start?.x).toBe(0);
    expect(positions[ids.orders]?.x).toBe(400);
    expect(positions[ids.track]?.x).toBe(800);
    // Children stacked top to bottom in button order, no overlap.
    expect(positions[ids.track]?.y).toBe(0);
    expect(positions[ids.ret]?.y).toBe(120);
    // Orders is centred on its two children; its siblings follow its branch.
    expect(positions[ids.orders]?.y).toBe(60);
    expect(positions[ids.hours]?.y).toBe(240);
    expect(positions[ids.contact]?.y).toBe(360);
    // The root card is centred on its whole block (0 to 460).
    expect(positions.start?.y).toBe(180);
  });

  it('mirrors columns right to left', () => {
    const { doc, ids } = workshop();
    const positions = layoutChatWorkshop(getChatWorkshopTree(doc.tree), {
      direction: 'rtl',
    });
    expect(positions[ids.orders]?.x).toBeLessThan(0);
  });
});

describe('to finish', () => {
  it('lists cards with no kind and no children, then the validation problems of each card', () => {
    const { doc, ids } = workshop();
    expect(listChatWorkshopToFinish(doc).map((entry) => entry.cardId)).toEqual([
      ids.track,
      ids.ret,
      ids.hours,
      ids.contact,
    ]);
    const kinds = setChatWorkshopKind(
      setChatWorkshopKind(doc, ids.track, 'llm', { resolver: 'unknown' }),
      ids.ret,
      'exit',
      { action: 'contact' }
    );
    const contract = {
      actions: [{ name: 'contact' }],
      lookups: [{ name: 'answer' }],
    };
    const entries = listChatWorkshopToFinish(kinds, contract);
    expect(entries).toEqual([
      expect.objectContaining({
        cardId: ids.track,
        issue: expect.objectContaining({ code: 'unregisteredResolver' }),
      }),
      { cardId: ids.hours },
      { cardId: ids.contact },
    ]);
  });

  it('the produced document passes validateTree once every leaf has a kind', () => {
    const { doc, ids } = workshop();
    let next = setChatWorkshopKind(doc, ids.track, 'llm', { resolver: 'answer' });
    next = setChatWorkshopKind(next, ids.ret, 'exit', { action: 'contact' });
    next = setChatWorkshopKind(next, ids.hours, 'fixed');
    next = linkChatWorkshopGoTo(next, ids.contact, ids.ret);
    const contract = {
      actions: [{ name: 'contact' }],
      lookups: [{ name: 'answer' }],
      facts: [],
    };
    expect(validateTree(next.tree, contract)).toEqual([]);
    expect(listChatWorkshopToFinish(next, contract)).toEqual([]);
  });
});

describe('navigation', () => {
  it('arrows go to the parent, the first child, the previous and next sibling', () => {
    const { doc, ids } = workshop();
    const tree = getChatWorkshopTree(doc.tree);
    expect(getChatWorkshopNeighbour(tree, ids.track, 'parent')).toBe(ids.orders);
    expect(getChatWorkshopNeighbour(tree, ids.orders, 'child')).toBe(ids.track);
    expect(getChatWorkshopNeighbour(tree, ids.hours, 'previous')).toBe(ids.orders);
    expect(getChatWorkshopNeighbour(tree, ids.hours, 'next')).toBe(ids.contact);
    expect(getChatWorkshopNeighbour(tree, ids.contact, 'next')).toBeNull();
    expect(getChatWorkshopNeighbour(tree, 'start', 'parent')).toBeNull();
  });
});

describe('keys: typing vs selected', () => {
  const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({ key: k, ...extra });
  const cmd = (type: ChatWorkshopCommand['type']) => ({ type });

  it('while typing, digits and Delete stay text; Enter, Tab and Esc are commands', () => {
    for (const digit of ['1', '2', '3', '4', '7'])
      expect(getChatWorkshopCommand(key(digit), true)).toBeNull();
    expect(getChatWorkshopCommand(key('Backspace'), true)).toBeNull();
    expect(getChatWorkshopCommand(key('Delete'), true)).toBeNull();
    expect(getChatWorkshopCommand(key('z', { ctrlKey: true }), true)).toBeNull();
    expect(getChatWorkshopCommand(key('Enter'), true)).toEqual(cmd('sibling'));
    expect(getChatWorkshopCommand(key('Tab'), true)).toEqual(cmd('child'));
    expect(getChatWorkshopCommand(key('Escape'), true)).toEqual(cmd('leave'));
    // An input method's Enter (Korean, Japanese) confirms the word, never adds a card.
    expect(getChatWorkshopCommand(key('Enter', { isComposing: true }), true)).toBeNull();
  });

  it('on a selected card, 1-4 set the kind, the rest edits the tree', () => {
    expect(getChatWorkshopCommand(key('1'), false)).toEqual({ type: 'kind', kind: 'goto' });
    expect(getChatWorkshopCommand(key('2'), false)).toEqual({ type: 'kind', kind: 'fixed' });
    expect(getChatWorkshopCommand(key('3'), false)).toEqual({ type: 'kind', kind: 'llm' });
    expect(getChatWorkshopCommand(key('4'), false)).toEqual({ type: 'kind', kind: 'exit' });
    expect(getChatWorkshopCommand(key('5'), false)).toBeNull();
    expect(getChatWorkshopCommand(key('Enter'), false)).toEqual(cmd('sibling'));
    expect(getChatWorkshopCommand(key('Tab'), false)).toEqual(cmd('child'));
    expect(getChatWorkshopCommand(key('Delete'), false)).toEqual(cmd('delete'));
    expect(getChatWorkshopCommand(key('Backspace'), false)).toEqual(cmd('delete'));
    expect(getChatWorkshopCommand(key('F2'), false)).toEqual(cmd('type'));
    expect(getChatWorkshopCommand(key('z', { ctrlKey: true }), false)).toEqual(cmd('undo'));
    expect(getChatWorkshopCommand(key('Z', { metaKey: true, shiftKey: true }), false)).toEqual(
      cmd('redo')
    );
    expect(getChatWorkshopCommand(key('y', { ctrlKey: true }), false)).toEqual(cmd('redo'));
    expect(getChatWorkshopCommand(key('ArrowRight'), false)).toEqual({ type: 'select', to: 'child' });
    expect(getChatWorkshopCommand(key('ArrowRight'), false, true)).toEqual({
      type: 'select',
      to: 'parent',
    });
    expect(getChatWorkshopCommand(key('a'), false)).toBeNull();
  });
});
