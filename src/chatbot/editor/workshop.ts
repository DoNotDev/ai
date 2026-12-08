// packages/features/ai/src/chatbot/editor/workshop.ts

/**
 * @fileoverview Chat tree workshop
 * @description Pure parts of the editor's workshop mode (`ChatTreeWorkshop`): the tree typed live
 * with a client, as cards on a mind map. No second format: the cards are read from the
 * `ChatTreeDocument` and every workshop edit is an edit of that document.
 *
 * - A card is a node, reached from its parent menu by a button whose label is the card's title
 *   (the root card's title is its own text: the greeting). A workshop child is a button whose id
 *   is its node's id: that button owns the node, so the drawing never changes when other buttons
 *   jump to it. Nodes of other trees are owned by the first button or `next` reaching them.
 * - Kinds (hotkeys 1-4): GoTo = a button to a node that already has its card (drawn as a jump
 *   arrow); Fixed = `message`; LLM = `resolve` (level L3, `onError` = the root card); Exit =
 *   `action`. No kind = `menu`: with children it is a choice (its children are its buttons),
 *   without children it is "to finish".
 * - Layout: tidy left-to-right tree (depth = column), deterministic.
 * - Keys: {@link getChatWorkshopCommand} (typing on a card vs a card selected).
 *
 * No React.
 *
 * @version 0.1.0
 * @since 0.3.14
 * @author AMBROISE PARK Consulting
 */

import { CHAT_AUDIENCES, CHAT_LEVELS } from '@donotdev/core';
import type {
  ChatChoice,
  ChatMenuNode,
  ChatNode,
  ChatNodeKind,
  ChatText,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';

import { getTreeTextUses, isQuotedChatKey } from '../document';
import { validateTreeIssues } from '../validateTree';
import type { ChatTreeContractCheck, ChatTreeIssue } from '../validateTree';
import {
  CHAT_EDITOR_ID_PATTERN,
  findNodeReferences,
  freeTextKey,
  removeChatChoice,
  removeChatNode,
  setChatChoice,
  setChatNode,
} from './edits';
import type { ChatNodeDefaults } from './edits';
import { getNodeLinks } from './layout';
import type { ChatNodePosition } from './layout';

// =============================================================================
// Kinds
// =============================================================================

/** Kind of a workshop card (no kind = `null`: a choice, or "to finish" without children). */
export type ChatWorkshopKind = 'goto' | 'fixed' | 'llm' | 'exit';

/** A kind a card's own node takes (GoTo is a button to another node, not a node). */
export type ChatWorkshopNodeKind = Exclude<ChatWorkshopKind, 'goto'>;

/** Kinds in hotkey order: key 1 = GoTo, 2 = Fixed, 3 = LLM, 4 = Exit. */
export const CHAT_WORKSHOP_KINDS: readonly ChatWorkshopKind[] = [
  'goto',
  'fixed',
  'llm',
  'exit',
];

/** Engine node kind of each node kind of the workshop (no kind = `menu`). */
export const CHAT_WORKSHOP_NODE_KINDS = {
  fixed: 'message',
  llm: 'resolve',
  exit: 'action',
} as const satisfies Record<ChatWorkshopNodeKind, ChatNodeKind>;

const KIND_OF_NODE: Partial<Record<ChatNodeKind, ChatWorkshopKind>> = {
  message: 'fixed',
  resolve: 'llm',
  action: 'exit',
};

// =============================================================================
// Cards
// =============================================================================

/** One card of the workshop mind map. */
export interface ChatWorkshopCard {
  /** Node id; for a GoTo card `<from node>><via>` (`menu>choice:card-4`). */
  id: string;
  /** Node the card is; absent on a GoTo card. */
  nodeId?: string;
  /** Engine kind of that node. */
  nodeKind?: ChatNodeKind;
  /** Parent card (null = a top card: the root card, or a node no start reaches). */
  parentId: string | null;
  /** Button of the parent menu that leads here (absent when reached by `next`, or on a top card). */
  choiceId?: string;
  /** Workshop kind; null = no kind (menu), or a node kind the workshop has no key for (prompt). */
  kind: ChatWorkshopKind | null;
  /** Text key of the card's title (button label, or the node's first line); absent: no title. */
  titleKey?: string;
  /** Child cards, in button order. */
  children: string[];
  /** Node a GoTo card jumps to. */
  target?: string;
  /** Column: 0 for top cards. */
  depth: number;
}

/** The cards of a tree. */
export interface ChatWorkshopTree {
  cards: Readonly<Record<string, ChatWorkshopCard>>;
  /** Top cards, in order (the root card first). */
  tops: readonly string[];
  /** Every card, depth first (display and navigation order). */
  order: readonly string[];
}

const edgeId = (from: string, via: string) => `${from}>${via}`;
const choiceOf = (via: string) =>
  via.startsWith('choice:') ? via.slice('choice:'.length) : undefined;

/** First text line key of a node (resolve: its pending line). */
function firstTextKey(node: ChatNode): string | undefined {
  if (node.kind === 'resolve') return node.pending?.key;
  if (node.kind === 'generate') return node.instructions[0]?.key;
  const text = node.text;
  if (text === undefined) return undefined;
  return 'key' in text ? text.key : text[0]?.key;
}

/**
 * Reads the cards of a tree: one card per node (owned by the button whose id is the node's id,
 * else by the first button or `next` reaching it, depth first from the welcome steps, lowest level first), one GoTo
 * card per other button or `next` to an existing node. `onError` links are not cards. Nodes no
 * welcome step reaches are top cards after the root card (the lowest level's welcome). Same tree, same cards.
 *
 * @param tree - Tree
 * @returns Cards
 */
export function getChatWorkshopTree(tree: ChatTree): ChatWorkshopTree {
  const nodes = tree.nodes;
  const has = (id: string) => Object.hasOwn(nodes, id);
  // A workshop child: the button whose id is its target's id owns that node.
  const owner = new Map<string, { from: string; via: string }>();
  for (const [id, node] of Object.entries(nodes)) {
    if (node.kind !== 'menu') continue;
    for (const choice of node.choices) {
      if (choice.id === choice.next && has(choice.next) && !owner.has(choice.next))
        owner.set(choice.next, { from: id, via: `choice:${choice.id}` });
    }
  }

  const cards: Record<string, ChatWorkshopCard> = {};
  const placed = new Set<string>();
  const order: string[] = [];
  const tops: string[] = [];

  const place = (
    nodeId: string,
    parent: ChatWorkshopCard | null,
    choice?: ChatChoice
  ) => {
    const node = nodes[nodeId];
    if (!node) return;
    const titleKey = choice ? choice.label?.key : firstTextKey(node);
    const card: ChatWorkshopCard = {
      id: nodeId,
      nodeId,
      nodeKind: node.kind,
      parentId: parent?.id ?? null,
      ...(choice ? { choiceId: choice.id } : {}),
      kind: KIND_OF_NODE[node.kind] ?? null,
      ...(titleKey ? { titleKey } : {}),
      children: [],
      depth: parent ? parent.depth + 1 : 0,
    };
    cards[nodeId] = card;
    placed.add(nodeId);
    order.push(nodeId);
    if (parent) parent.children.push(nodeId);
    else tops.push(nodeId);
    for (const link of getNodeLinks(node)) {
      if (link.via === 'onError' || !has(link.target)) continue;
      const choiceId = choiceOf(link.via);
      const button =
        choiceId !== undefined && node.kind === 'menu'
          ? node.choices.find((c) => c.id === choiceId)
          : undefined;
      const claimed = owner.get(link.target);
      const owns =
        claimed === undefined ||
        (claimed.from === nodeId && claimed.via === link.via);
      if (!placed.has(link.target) && owns) {
        place(link.target, card, button);
        continue;
      }
      const id = edgeId(nodeId, link.via);
      cards[id] = {
        id,
        parentId: nodeId,
        ...(choiceId !== undefined ? { choiceId } : {}),
        kind: 'goto',
        ...(button?.label ? { titleKey: button.label.key } : {}),
        children: [],
        target: link.target,
        depth: card.depth + 1,
      };
      order.push(id);
      card.children.push(id);
    }
  };

  const starts = [
    ...CHAT_AUDIENCES.flatMap((level) => tree.welcome[level] ?? []),
    ...(tree.intents ?? []).map((intent) => intent.next),
  ];
  for (const id of starts) if (has(id) && !placed.has(id)) place(id, null);
  // Nodes no start reaches; a node whose owner is not drawn yet waits for it (then: cycles).
  for (const waitForOwner of [true, false]) {
    for (const id of Object.keys(nodes)) {
      if (placed.has(id)) continue;
      const claimed = owner.get(id);
      if (waitForOwner && claimed && !placed.has(claimed.from)) continue;
      place(id, null);
    }
  }
  return { cards, tops, order };
}

/**
 * Whether a card is "to finish": a node with no kind (an empty menu) and no children.
 *
 * @param card - Card
 */
export const isChatWorkshopCardToFinish = (card: ChatWorkshopCard): boolean =>
  card.nodeKind === 'menu' && card.children.length === 0;

/** One entry of the "to finish" list. */
export interface ChatWorkshopToFinish {
  cardId: string;
  /** The validation problem of the card's node; absent = no kind and no children. */
  issue?: ChatTreeIssue;
}

/**
 * What is left to finish after a workshop, in card order: every card with no kind and no children,
 * then on each card the problems `validateTreeIssues` ties to its node (missing targets, unknown
 * action or lookup, too many buttons…). Tree-level problems stay in the editor's tree panel.
 *
 * @param document - Draft
 * @param contract - Host contract parts to check names against (as `validateTreeIssues`)
 * @returns Entries
 */
export function listChatWorkshopToFinish(
  document: ChatTreeDocument,
  contract?: ChatTreeContractCheck
): ChatWorkshopToFinish[] {
  const { cards, order } = getChatWorkshopTree(document.tree);
  const byNode = new Map<string, ChatTreeIssue[]>();
  for (const issue of validateTreeIssues(document.tree, contract)) {
    if (issue.nodeId === undefined) continue;
    byNode.set(issue.nodeId, [...(byNode.get(issue.nodeId) ?? []), issue]);
  }
  const entries: ChatWorkshopToFinish[] = [];
  for (const id of order) {
    const card = cards[id];
    if (!card?.nodeId) continue;
    if (isChatWorkshopCardToFinish(card)) entries.push({ cardId: id });
    for (const issue of byNode.get(card.nodeId) ?? [])
      entries.push({ cardId: id, issue });
  }
  return entries;
}

/**
 * The card next to one, for arrow keys: its parent, its first child, or its previous / next
 * sibling (top cards are siblings).
 *
 * @param tree - Cards
 * @param cardId - Card
 * @param to - Direction
 * @returns Card id, or null at an edge
 */
export function getChatWorkshopNeighbour(
  tree: ChatWorkshopTree,
  cardId: string,
  to: 'parent' | 'child' | 'previous' | 'next'
): string | null {
  const card = tree.cards[cardId];
  if (!card) return null;
  if (to === 'parent') return card.parentId;
  if (to === 'child') return card.children[0] ?? null;
  const siblings =
    card.parentId === null
      ? tree.tops
      : (tree.cards[card.parentId]?.children ?? []);
  const index = siblings.indexOf(cardId) + (to === 'next' ? 1 : -1);
  return siblings[index] ?? null;
}

// =============================================================================
// Edits
// =============================================================================

/**
 * A new card id (`card-1`, `card-2`…), free as a node id and as a button id in every menu.
 *
 * @param document - Draft
 * @returns Id
 */
export function freeChatWorkshopId(document: ChatTreeDocument): string {
  const used = new Set(Object.keys(document.tree.nodes));
  for (const node of Object.values(document.tree.nodes)) {
    if (node.kind === 'menu') node.choices.forEach((c) => used.add(c.id));
  }
  let n = 1;
  while (used.has(`card-${n}`)) n++;
  return `card-${n}`;
}

function requireCard(document: ChatTreeDocument, cardId: string) {
  const tree = getChatWorkshopTree(document.tree);
  const card = tree.cards[cardId];
  if (!card) throw new Error(`Unknown card "${cardId}"`);
  return { tree, card };
}

function requireMenu(document: ChatTreeDocument, nodeId: string): ChatMenuNode {
  const node = document.tree.nodes[nodeId];
  if (node?.kind !== 'menu')
    throw new Error(`Card "${nodeId}" has a kind: it has no children`);
  return node;
}

const usedKeys = (tree: ChatTree) =>
  new Set(getTreeTextUses(tree).map((use) => use.text.key));

/**
 * `after` without the texts the edit stopped using: keys `before`'s tree used that `after`'s
 * tree no longer uses (other unused texts are left alone).
 */
function dropUnusedTexts(
  before: ChatTreeDocument,
  after: ChatTreeDocument
): ChatTreeDocument {
  const document = after;
  const used = usedKeys(after.tree);
  const drop = new Set(
    [...usedKeys(before.tree)].filter(
      (key) => !used.has(key) && !isQuotedChatKey(key)
    )
  );
  if (drop.size === 0) return document;
  const messages: Record<string, Record<string, string>> = {};
  for (const [language, texts] of Object.entries(document.messages)) {
    messages[language] = Object.fromEntries(
      Object.entries(texts).filter(([key]) => !drop.has(key))
    );
  }
  return { ...document, messages };
}

/**
 * Starts a workshop on a tree with no welcome step: one root card, a menu whose text (in
 * `language`) is the greeting, as the `public` welcome. A tree that has a welcome step is
 * returned as is.
 *
 * @param document - Draft
 * @param language - Language the greeting is written in
 * @param greeting - Greeting (business name already in it)
 * @returns New document
 */
export function createChatWorkshopRoot(
  document: ChatTreeDocument,
  language: string,
  greeting: string
): ChatTreeDocument {
  if (Object.keys(document.tree.welcome).length > 0) return document;
  const id = Object.hasOwn(document.tree.nodes, 'start')
    ? freeChatWorkshopId(document)
    : 'start';
  const key = freeTextKey(document, `${id}.text`);
  const root: ChatMenuNode = { kind: 'menu', text: { key }, choices: [] };
  return {
    ...document,
    tree: {
      ...document.tree,
      welcome: { public: id },
      nodes: { ...document.tree.nodes, [id]: root },
    },
    messages: {
      ...document.messages,
      [language]: { ...document.messages[language], [key]: greeting },
    },
  };
}

/**
 * Adds an empty card (a menu with no button, title key `<id>.label` not written yet) as the last
 * child of a card with no kind (`child`), or right after a card in its parent (`sibling`). The new
 * node is owned by its button (button id = node id).
 *
 * @param document - Draft
 * @param cardId - Card the new one goes under or after
 * @param place - `child` or `sibling`
 * @param newId - Id of the new card ({@link freeChatWorkshopId})
 * @returns New document
 * @throws On an invalid or taken id, a child of a card with a kind or of a GoTo, a sibling of a
 * top card or of a card not reached by a button
 */
export function addChatWorkshopCard(
  document: ChatTreeDocument,
  cardId: string,
  place: 'child' | 'sibling',
  newId: string
): ChatTreeDocument {
  if (!CHAT_EDITOR_ID_PATTERN.test(newId))
    throw new Error(`Invalid card id "${newId}"`);
  if (Object.hasOwn(document.tree.nodes, newId))
    throw new Error(`Card "${newId}" already exists`);
  const { tree, card } = requireCard(document, cardId);
  let menuId: string;
  let index: number;
  if (place === 'child') {
    if (!card.nodeId) throw new Error(`Card "${cardId}" is a GoTo: it has no children`);
    menuId = card.nodeId;
    index = requireMenu(document, menuId).choices.length;
  } else {
    const parent = card.parentId === null ? undefined : tree.cards[card.parentId];
    if (!parent?.nodeId || card.choiceId === undefined)
      throw new Error(`Card "${cardId}" has no sibling buttons`);
    menuId = parent.nodeId;
    const choices = requireMenu(document, menuId).choices;
    index = choices.findIndex((c) => c.id === card.choiceId) + 1;
  }
  const menu = requireMenu(document, menuId);
  if (menu.choices.some((c) => c.id === newId))
    throw new Error(`Card "${menuId}" already has a button "${newId}"`);
  const choice: ChatChoice = {
    id: newId,
    label: { key: freeTextKey(document, `${newId}.label`) },
    next: newId,
  };
  const empty: ChatMenuNode = { kind: 'menu', choices: [] };
  return {
    ...document,
    tree: {
      ...document.tree,
      nodes: {
        ...document.tree.nodes,
        [menuId]: {
          ...menu,
          choices: [
            ...menu.choices.slice(0, index),
            choice,
            ...menu.choices.slice(index),
          ],
        },
        [newId]: empty,
      },
    },
  };
}

/**
 * Sets the kind of a card with no children: Fixed = `message` (text key `<id>.text`, written
 * afterwards), LLM = `resolve` (`defaults.resolver`, level L3, `onError` = the root card),
 * Exit = `action` (`defaults.action`), null = no kind (an empty menu). The node's old texts that
 * nothing uses any more are removed. The same kind again returns the document as is.
 *
 * @param document - Draft
 * @param cardId - Card (a node card, not the root card)
 * @param kind - Node kind, or null
 * @param defaults - Action / resolver a new Exit / LLM card uses (the contract's first)
 * @returns New document
 * @throws On the root card, a GoTo card, or a card with children (a kind other than null)
 */
export function setChatWorkshopKind(
  document: ChatTreeDocument,
  cardId: string,
  kind: ChatWorkshopNodeKind | null,
  defaults: ChatNodeDefaults = {}
): ChatTreeDocument {
  const { card } = requireCard(document, cardId);
  const nodeId = card.nodeId;
  if (!nodeId) throw new Error(`Card "${cardId}" is a GoTo: link it instead`);
  if (card.parentId === null)
    throw new Error(`Card "${cardId}" is a top card: it stays a choice`);
  const old = document.tree.nodes[nodeId];
  if (!old) throw new Error(`Unknown node "${nodeId}"`);
  const engineKind = kind === null ? 'menu' : CHAT_WORKSHOP_NODE_KINDS[kind];
  if (old.kind === engineKind) return document;
  if (card.children.length > 0)
    throw new Error(`Card "${cardId}" has children: it stays a choice`);
  let node: ChatNode;
  switch (kind) {
    case null:
      node = { kind: 'menu', choices: [] };
      break;
    case 'fixed': {
      const text: ChatText = { key: freeTextKey(document, `${nodeId}.text`) };
      node = { kind: 'message', text };
      break;
    }
    case 'llm': {
      const root = CHAT_AUDIENCES.map((level) => document.tree.welcome[level]).find(
        (node) => node !== undefined
      );
      if (root === undefined) throw new Error('The tree has no root card');
      node = {
        kind: 'resolve',
        resolver: defaults.resolver ?? '',
        level: CHAT_LEVELS.MODEL,
        onError: root,
      };
      break;
    }
    case 'exit':
      node = { kind: 'action', action: defaults.action ?? '' };
      break;
  }
  return dropUnusedTexts(document, setChatNode(document, nodeId, node));
}

/**
 * Makes a card a GoTo: its button jumps to an existing node (a level or any card). A card with no
 * children loses its own node (and the texts only it used); a GoTo card is retargeted.
 *
 * @param document - Draft
 * @param cardId - Card reached by a button
 * @param target - Node to jump to
 * @returns New document
 * @throws On a top card, a card with children, an unknown target, a jump to itself, or a card
 * other buttons already jump to
 */
export function linkChatWorkshopGoTo(
  document: ChatTreeDocument,
  cardId: string,
  target: string
): ChatTreeDocument {
  const { tree, card } = requireCard(document, cardId);
  const parent = card.parentId === null ? undefined : tree.cards[card.parentId];
  if (!parent?.nodeId || card.choiceId === undefined)
    throw new Error(`Card "${cardId}" is not a button: it cannot jump`);
  if (!Object.hasOwn(document.tree.nodes, target))
    throw new Error(`Unknown node "${target}"`);
  if (card.kind === 'goto') {
    return card.target === target
      ? document
      : setChatChoice(document, parent.nodeId, card.choiceId, { next: target });
  }
  const nodeId = card.nodeId;
  if (!nodeId) throw new Error(`Unknown card "${cardId}"`);
  if (target === nodeId) throw new Error(`Card "${cardId}" cannot jump to itself`);
  if (card.children.length > 0)
    throw new Error(`Card "${cardId}" has children: it cannot jump`);
  const others = findNodeReferences(document.tree, nodeId).filter(
    (ref) =>
      !(
        ref.kind === 'node' &&
        ref.nodeId === parent.nodeId &&
        ref.via === `choice:${card.choiceId}`
      )
  );
  if (others.length > 0)
    throw new Error(`Card "${cardId}" is a jump target: it cannot jump`);
  const linked = setChatChoice(document, parent.nodeId, card.choiceId, {
    next: target,
  });
  return dropUnusedTexts(document, removeChatNode(linked, nodeId));
}

/** The node ids of a card and of every card it owns below it. */
function ownedNodes(tree: ChatWorkshopTree, cardId: string): string[] {
  const card = tree.cards[cardId];
  if (!card?.nodeId) return [];
  return [card.nodeId, ...card.children.flatMap((id) => ownedNodes(tree, id))];
}

/**
 * Removes a card: a GoTo card loses its button (or `next`); a node card is removed with its whole
 * branch, and every button jumping into that branch goes too. Texts nothing uses any more are
 * removed.
 *
 * @param document - Draft
 * @param cardId - Card (not a top card)
 * @returns New document
 * @throws On a top card (the root card stays)
 */
export function removeChatWorkshopCard(
  document: ChatTreeDocument,
  cardId: string
): ChatTreeDocument {
  const { tree, card } = requireCard(document, cardId);
  const parent = card.parentId === null ? undefined : tree.cards[card.parentId];
  const parentNode = parent?.nodeId ? document.tree.nodes[parent.nodeId] : undefined;
  if (!parent?.nodeId || !parentNode)
    throw new Error(`Card "${cardId}" is a top card: it stays`);
  let next = document;
  if (card.choiceId !== undefined) {
    next = removeChatChoice(next, parent.nodeId, card.choiceId);
  } else if (card.kind === 'goto') {
    switch (parentNode.kind) {
      case 'message':
      case 'action':
      case 'resolve':
      case 'generate':
        next = setChatNode(next, parent.nodeId, { ...parentNode, next: undefined });
        break;
      case 'prompt':
        next = setChatNode(next, parent.nodeId, { ...parentNode, next: '' });
        break;
      case 'menu':
      case 'propose':
        break;
    }
  }
  for (const nodeId of ownedNodes(tree, cardId)) {
    if (Object.hasOwn(next.tree.nodes, nodeId))
      next = removeChatNode(next, nodeId, { clearReferences: true });
  }
  return dropUnusedTexts(document, next);
}

/**
 * Re-parents a card reached by a button: its button moves to the end of another card with no
 * kind (a card dropped on it). Its branch moves with it.
 *
 * @param document - Draft
 * @param cardId - Card to move
 * @param parentCardId - New parent (a node card with no kind, outside the moved branch)
 * @returns New document (the same one when the parent does not change)
 * @throws On a top card, a card not reached by a button, a parent with a kind or a GoTo, a parent
 * inside the moved branch
 */
export function moveChatWorkshopCard(
  document: ChatTreeDocument,
  cardId: string,
  parentCardId: string
): ChatTreeDocument {
  const { tree, card } = requireCard(document, cardId);
  const from = card.parentId === null ? undefined : tree.cards[card.parentId];
  if (!from?.nodeId || card.choiceId === undefined)
    throw new Error(`Card "${cardId}" is not a button: it cannot move`);
  if (card.parentId === parentCardId) return document;
  const to = tree.cards[parentCardId];
  if (!to?.nodeId) throw new Error(`Card "${parentCardId}" cannot take children`);
  for (let at: ChatWorkshopCard | undefined = to; at; ) {
    if (at.id === cardId)
      throw new Error(`Card "${cardId}" cannot move into its own branch`);
    at = at.parentId === null ? undefined : tree.cards[at.parentId];
  }
  const target = requireMenu(document, to.nodeId);
  const source = requireMenu(document, from.nodeId);
  const choice = source.choices.find((c) => c.id === card.choiceId);
  if (!choice) throw new Error(`Unknown button "${card.choiceId}"`);
  let id = choice.id;
  if (target.choices.some((c) => c.id === id)) {
    const ids = new Set(target.choices.map((c) => c.id));
    let n = target.choices.length + 1;
    while (ids.has(`choice-${n}`)) n++;
    id = `choice-${n}`;
  }
  const without = setChatNode(document, from.nodeId, {
    ...source,
    choices: source.choices.filter((c) => c.id !== choice.id),
  });
  return setChatNode(without, to.nodeId, {
    ...target,
    choices: [...target.choices, { ...choice, id }],
  });
}

// =============================================================================
// Layout
// =============================================================================

/** Spacing of {@link layoutChatWorkshop}, in canvas units. */
export interface ChatWorkshopLayoutOptions {
  /** Width of a card. Default 320. */
  cardWidth?: number;
  /** Space between columns. Default 96. */
  gapX?: number;
  /** Space between cards of a column. Default 24. */
  gapY?: number;
  /** Height of a card (measured, or {@link estimateChatWorkshopCardHeight}). Default 96. */
  cardHeight?: (card: ChatWorkshopCard) => number;
  /** `rtl`: columns grow toward the start side (x mirrored). Default `ltr`. */
  direction?: 'ltr' | 'rtl';
}

/**
 * Estimated height of a card before it is measured: a kind line and the title, about 18
 * characters per line.
 *
 * @param title - Card title
 * @returns Height in canvas units
 */
export const estimateChatWorkshopCardHeight = (title: string): number =>
  72 + 32 * Math.max(1, Math.ceil(title.length / 18));

/**
 * Tidy left-to-right layout: column = depth, each card centred on the block of its children,
 * branches never overlap, top cards stacked. Pure: same cards, same positions.
 *
 * @param tree - Cards
 * @param options - Spacing
 * @returns Top-start corner of every card
 */
export function layoutChatWorkshop(
  tree: ChatWorkshopTree,
  options: ChatWorkshopLayoutOptions = {}
): Record<string, ChatNodePosition> {
  const cardWidth = options.cardWidth ?? 320;
  const gapX = options.gapX ?? 96;
  const gapY = options.gapY ?? 24;
  const height = (card: ChatWorkshopCard) => options.cardHeight?.(card) ?? 96;
  const sign = options.direction === 'rtl' ? -1 : 1;
  const extents = new Map<string, number>();

  /** Height of a card's branch: its own height, or its children's stack when taller. */
  const extent = (id: string): number => {
    const known = extents.get(id);
    if (known !== undefined) return known;
    const card = tree.cards[id];
    if (!card) return 0;
    const children = card.children.reduce(
      (sum, child, index) => sum + extent(child) + (index > 0 ? gapY : 0),
      0
    );
    const value = Math.max(height(card), children);
    extents.set(id, value);
    return value;
  };

  const positions: Record<string, ChatNodePosition> = {};
  const place = (id: string, top: number) => {
    const card = tree.cards[id];
    if (!card) return;
    const own = extent(id);
    positions[id] = {
      x: sign * card.depth * (cardWidth + gapX),
      y: top + (own - height(card)) / 2,
    };
    const stack = card.children.reduce(
      (sum, child, index) => sum + extent(child) + (index > 0 ? gapY : 0),
      0
    );
    let childTop = top + (own - stack) / 2;
    for (const child of card.children) {
      place(child, childTop);
      childTop += extent(child) + gapY;
    }
  };

  let top = 0;
  for (const id of tree.tops) {
    place(id, top);
    top += extent(id) + gapY * 3;
  }
  return positions;
}

// =============================================================================
// Keys
// =============================================================================

/** What a key does in the workshop. */
export type ChatWorkshopCommand =
  | { type: 'sibling' }
  | { type: 'child' }
  | { type: 'kind'; kind: ChatWorkshopKind }
  | { type: 'delete' }
  | { type: 'undo' }
  | { type: 'redo' }
  /** Stop typing; the card stays selected. */
  | { type: 'leave' }
  /** Start typing on the selected card. */
  | { type: 'type' }
  | { type: 'select'; to: 'parent' | 'child' | 'previous' | 'next' };

/** The parts of a keyboard event the workshop reads. */
export interface ChatWorkshopKey {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** An input method is composing (Korean, Japanese…): its Enter is not a command. */
  isComposing?: boolean;
}

/**
 * The command of a key. Typing on a card: Enter = new sibling, Tab = new child, Esc = stop typing;
 * every other key (digits included) is text. A card selected: Enter = new sibling, Tab = new child,
 * 1-4 = kind (GoTo, Fixed, LLM, Exit), Delete / Backspace = remove, Ctrl/Cmd+Z = undo,
 * Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y = redo, F2 = type on it, arrows = parent / first child / previous /
 * next sibling (mirrored in right-to-left).
 *
 * @param event - Key
 * @param typing - Whether a card is being typed on
 * @param rtl - Right-to-left canvas
 * @returns Command, or null (the key does its default)
 */
export function getChatWorkshopCommand(
  event: ChatWorkshopKey,
  typing: boolean,
  rtl = false
): ChatWorkshopCommand | null {
  if (event.isComposing) return null;
  const mod = event.ctrlKey === true || event.metaKey === true;
  const plain = !mod && !event.altKey && !event.shiftKey;
  if (typing) {
    if (event.key === 'Escape') return { type: 'leave' };
    if (!plain) return null;
    if (event.key === 'Enter') return { type: 'sibling' };
    if (event.key === 'Tab') return { type: 'child' };
    return null;
  }
  if (mod && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'z') return { type: event.shiftKey ? 'redo' : 'undo' };
    if (key === 'y' && !event.shiftKey) return { type: 'redo' };
    return null;
  }
  if (!plain) return null;
  const hotkey = CHAT_WORKSHOP_KINDS[Number(event.key) - 1];
  if (/^[1-9]$/.test(event.key) && hotkey) return { type: 'kind', kind: hotkey };
  switch (event.key) {
    case 'Enter':
      return { type: 'sibling' };
    case 'Tab':
      return { type: 'child' };
    case 'Delete':
    case 'Backspace':
      return { type: 'delete' };
    case 'F2':
      return { type: 'type' };
    case 'ArrowLeft':
      return { type: 'select', to: rtl ? 'child' : 'parent' };
    case 'ArrowRight':
      return { type: 'select', to: rtl ? 'parent' : 'child' };
    case 'ArrowUp':
      return { type: 'select', to: 'previous' };
    case 'ArrowDown':
      return { type: 'select', to: 'next' };
    default:
      return null;
  }
}
