// packages/features/ai/src/chatbot/editor/edits.ts

/**
 * @fileoverview Chat tree edits
 * @description Pure, immutable edits of a `ChatTreeDocument` (the editor store applies them to its
 * draft): texts with the placeholder guard, nodes, buttons (choices) and roots. Every function
 * returns a new document and throws on an invalid edit (unknown node, taken id): the store turns
 * that into a visible error. No React.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatHostContract,
  ChatChoice,
  ChatCondition,
  ChatMenuNode,
  ChatNode,
  ChatNodeKind,
  ChatRoot,
  ChatText,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';

import {
  findUnreferencedChatTexts,
  getRequiredPlaceholders,
  getTextPlaceholders,
  getTreeTextUses,
  isQuotedChatKey,
} from '../document';
import { getNodeLinks } from './layout';

/** Valid node and choice ids: a letter, then letters, digits, `_` or `-` (they become text keys). */
export const CHAT_EDITOR_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** `maxLength` of a new prompt node (the admin changes it in the panel). */
export const CHAT_EDITOR_PROMPT_MAX_LENGTH = 300;

/** Something in the tree that points to a node. */
export type ChatNodeReference =
  | { kind: 'root'; index: number }
  | { kind: 'node'; nodeId: string; via: string }
  | { kind: 'intent'; intentId: string }
  | { kind: 'freeText' };

/**
 * Everything that points to a node: roots, other nodes' links (choices, next, onError), intents,
 * the free-text fallback.
 *
 * @param tree - Tree
 * @param nodeId - Node pointed to
 * @returns References (empty = the node can be removed as is)
 */
export function findNodeReferences(
  tree: ChatTree,
  nodeId: string
): ChatNodeReference[] {
  const refs: ChatNodeReference[] = [];
  tree.roots.forEach((root, index) => {
    if (root.node === nodeId) refs.push({ kind: 'root', index });
  });
  for (const [id, node] of Object.entries(tree.nodes)) {
    for (const link of getNodeLinks(node)) {
      if (link.target === nodeId)
        refs.push({ kind: 'node', nodeId: id, via: link.via });
    }
  }
  for (const intent of tree.intents ?? []) {
    if (intent.next === nodeId)
      refs.push({ kind: 'intent', intentId: intent.id });
  }
  if (tree.freeText?.fallback === nodeId) refs.push({ kind: 'freeText' });
  return refs;
}

// =============================================================================
// Helpers
// =============================================================================

const withTree = (
  document: ChatTreeDocument,
  tree: ChatTree
): ChatTreeDocument => ({
  ...document,
  tree,
});

const withNodes = (
  document: ChatTreeDocument,
  nodes: Record<string, ChatNode>
): ChatTreeDocument => withTree(document, { ...document.tree, nodes });

function requireNode(document: ChatTreeDocument, nodeId: string): ChatNode {
  const node = document.tree.nodes[nodeId];
  if (!node) throw new Error(`Unknown node "${nodeId}"`);
  return node;
}

function requireMenu(document: ChatTreeDocument, nodeId: string): ChatMenuNode {
  const node = requireNode(document, nodeId);
  if (node.kind !== 'menu') throw new Error(`Node "${nodeId}" is not a menu`);
  return node;
}

/** Moves the item at `index` by `offset` (clamped); same array when it cannot move. */
function moveItem<T>(
  items: readonly T[],
  index: number,
  offset: number
): readonly T[] {
  const to = index + offset;
  if (index < 0 || index >= items.length || to < 0 || to >= items.length)
    return items;
  const copy = [...items];
  const [item] = copy.splice(index, 1);
  copy.splice(to, 0, item as T);
  return copy;
}

/**
 * A text key no language and no tree text uses yet: `base`, else `base-2`, `base-3`… (also used by
 * the workshop edits, `workshop.ts`).
 *
 * @param document - Draft
 * @param base - Wanted key
 * @returns Free key
 */
export function freeTextKey(document: ChatTreeDocument, base: string): string {
  const used = new Set(
    getTreeTextUses(document.tree).map((use) => use.text.key)
  );
  for (const texts of Object.values(document.messages)) {
    Object.keys(texts).forEach((key) => used.add(key));
  }
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

// =============================================================================
// Texts
// =============================================================================

/** Result of {@link setChatText}. */
export interface ChatTextEditResult {
  document: ChatTreeDocument;
  /** Placeholders the edit dropped; when not empty, the edit was refused (`document` unchanged). */
  dropped: string[];
}

/**
 * Sets the text of a key in one language. Refused when it drops a placeholder the original text
 * had (see `getRequiredPlaceholders`): live values fill them at runtime.
 *
 * @param document - Draft
 * @param base - Document the draft started from (published; null before the first publish), for the placeholder guard
 * @param language - Language
 * @param key - Text key (tenant namespace)
 * @param text - New text
 * @returns New document, or the same one and the dropped placeholders
 * @throws On a quoted key (`ns:key`): edit it in its own namespace
 */
export function setChatText(
  document: ChatTreeDocument,
  base: ChatTreeDocument | null,
  language: string,
  key: string,
  text: string
): ChatTextEditResult {
  if (isQuotedChatKey(key)) {
    throw new Error(`Text "${key}" belongs to another namespace`);
  }
  const kept = getTextPlaceholders(text);
  const dropped = getRequiredPlaceholders(
    base,
    document.tree,
    language,
    key
  ).filter((name) => !kept.includes(name));
  if (dropped.length > 0) return { document, dropped };
  return {
    document: {
      ...document,
      messages: {
        ...document.messages,
        [language]: { ...document.messages[language], [key]: text },
      },
    },
    dropped: [],
  };
}

// =============================================================================
// Nodes
// =============================================================================

/** Registry names a new node starts with (first registered action / resolver). */
export interface ChatNodeDefaults {
  action?: string;
  resolver?: string;
}

/**
 * Adds a node of a kind with fresh text keys (`<id>.text`, …, empty until written). Required links
 * of the kind start empty, so validation lists them on the node until the admin sets them.
 *
 * @param document - Draft
 * @param nodeId - New id ({@link CHAT_EDITOR_ID_PATTERN})
 * @param kind - Node kind
 * @param defaults - Action / resolver a new action / resolve node uses
 * @returns New document
 * @throws On an invalid or taken id
 */
export function addChatNode(
  document: ChatTreeDocument,
  nodeId: string,
  kind: ChatNodeKind,
  defaults: ChatNodeDefaults = {}
): ChatTreeDocument {
  if (!CHAT_EDITOR_ID_PATTERN.test(nodeId))
    throw new Error(`Invalid node id "${nodeId}"`);
  if (Object.hasOwn(document.tree.nodes, nodeId)) {
    throw new Error(`Node "${nodeId}" already exists`);
  }
  const text = { key: freeTextKey(document, `${nodeId}.text`) };
  let node: ChatNode;
  switch (kind) {
    case 'message':
      node = { kind, text };
      break;
    case 'menu':
      node = { kind, text, choices: [] };
      break;
    case 'action':
      node = { kind, action: defaults.action ?? '' };
      break;
    case 'ask':
      node = {
        kind,
        text,
        fields: [],
        submit: { key: freeTextKey(document, `${nodeId}.submit`) },
        next: '',
      };
      break;
    case 'prompt':
      node = {
        kind,
        text,
        answer: 'answer',
        maxLength: CHAT_EDITOR_PROMPT_MAX_LENGTH,
        next: '',
      };
      break;
    case 'resolve':
      node = {
        kind,
        resolver: defaults.resolver ?? '',
        level: 'L2',
        pending: { key: freeTextKey(document, `${nodeId}.pending`) },
        onError: '',
      };
      break;
  }
  return withNodes(document, { ...document.tree.nodes, [nodeId]: node });
}

/**
 * Replaces a node (the panel's field edits: next, action, resolver, level, limits…).
 *
 * @param document - Draft
 * @param nodeId - Existing node
 * @param node - New node
 * @returns New document
 */
export function setChatNode(
  document: ChatTreeDocument,
  nodeId: string,
  node: ChatNode
): ChatTreeDocument {
  requireNode(document, nodeId);
  return withNodes(document, { ...document.tree.nodes, [nodeId]: node });
}

/** Removes `nodeId` from one node's links (a choice pointing there is removed). */
function unlink(node: ChatNode, nodeId: string): ChatNode {
  switch (node.kind) {
    case 'menu':
      return {
        ...node,
        choices: node.choices.filter((choice) => choice.next !== nodeId),
      };
    case 'message':
    case 'action':
      return node.next === nodeId ? { ...node, next: undefined } : node;
    case 'ask':
    case 'prompt':
      return node.next === nodeId ? { ...node, next: '' } : node;
    case 'resolve':
      return {
        ...node,
        next: node.next === nodeId ? undefined : node.next,
        onError: node.onError === nodeId ? '' : node.onError,
      };
  }
}

/**
 * Removes a node. A node still referenced is refused unless `clearReferences`: then roots and
 * intents pointing to it are removed, menu buttons pointing to it are removed, optional `next`
 * links are dropped and required links (ask/prompt `next`, `onError`, free-text fallback) are
 * emptied, so validation shows what to rewire. Its texts stay in `messages`: once no step uses
 * them, validation reports them (`unreferencedText`) and {@link removeUnreferencedChatTexts}
 * removes them.
 *
 * @param document - Draft
 * @param nodeId - Node to remove
 * @param options - `clearReferences`: clear what points to it
 * @returns New document
 * @throws On an unknown node, or a referenced one without `clearReferences`
 */
export function removeChatNode(
  document: ChatTreeDocument,
  nodeId: string,
  options: { clearReferences?: boolean } = {}
): ChatTreeDocument {
  requireNode(document, nodeId);
  const refs = findNodeReferences(document.tree, nodeId).filter(
    (ref) => !(ref.kind === 'node' && ref.nodeId === nodeId)
  );
  if (refs.length > 0 && !options.clearReferences) {
    throw new Error(`Node "${nodeId}" is still referenced (${refs.length})`);
  }
  const nodes: Record<string, ChatNode> = {};
  for (const [id, node] of Object.entries(document.tree.nodes)) {
    if (id !== nodeId) nodes[id] = unlink(node, nodeId);
  }
  const tree: ChatTree = {
    ...document.tree,
    roots: document.tree.roots.filter((root) => root.node !== nodeId),
    nodes,
    ...(document.tree.intents
      ? {
          intents: document.tree.intents.filter(
            (intent) => intent.next !== nodeId
          ),
        }
      : {}),
    ...(document.tree.freeText
      ? {
          freeText: {
            ...document.tree.freeText,
            fallback:
              document.tree.freeText.fallback === nodeId
                ? ''
                : document.tree.freeText.fallback,
          },
        }
      : {}),
  };
  return withTree(document, tree);
}

// =============================================================================
// Buttons (menu choices)
// =============================================================================

/**
 * Adds a button at the end of a menu: id `choice-<n>`, label key `<menuId>.<choiceId>` (empty
 * until written), no target yet (validation shows it).
 *
 * @param document - Draft
 * @param menuId - Menu node
 * @returns New document and the new choice id
 */
export function addChatChoice(
  document: ChatTreeDocument,
  menuId: string
): { document: ChatTreeDocument; choiceId: string } {
  const menu = requireMenu(document, menuId);
  const ids = new Set(menu.choices.map((choice) => choice.id));
  let n = menu.choices.length + 1;
  while (ids.has(`choice-${n}`)) n++;
  const choiceId = `choice-${n}`;
  const choice: ChatChoice = {
    id: choiceId,
    label: { key: freeTextKey(document, `${menuId}.${choiceId}`) },
    next: '',
  };
  return {
    document: setChatNode(document, menuId, {
      ...menu,
      choices: [...menu.choices, choice],
    }),
    choiceId,
  };
}

/**
 * Removes a button.
 *
 * @param document - Draft
 * @param menuId - Menu node
 * @param choiceId - Button
 * @returns New document
 */
export function removeChatChoice(
  document: ChatTreeDocument,
  menuId: string,
  choiceId: string
): ChatTreeDocument {
  const menu = requireMenu(document, menuId);
  return setChatNode(document, menuId, {
    ...menu,
    choices: menu.choices.filter((choice) => choice.id !== choiceId),
  });
}

/**
 * Moves a button up (`-1`) or down (`1`) in its menu; no change at either end.
 *
 * @param document - Draft
 * @param menuId - Menu node
 * @param choiceId - Button
 * @param offset - `-1` or `1`
 * @returns New document
 */
export function moveChatChoice(
  document: ChatTreeDocument,
  menuId: string,
  choiceId: string,
  offset: -1 | 1
): ChatTreeDocument {
  const menu = requireMenu(document, menuId);
  const index = menu.choices.findIndex((choice) => choice.id === choiceId);
  return setChatNode(document, menuId, {
    ...menu,
    choices: moveItem(menu.choices, index, offset),
  });
}

/**
 * Retargets a button and/or sets who sees it (`when: null` = everyone).
 *
 * @param document - Draft
 * @param menuId - Menu node
 * @param choiceId - Button
 * @param patch - New target and/or condition
 * @returns New document
 */
export function setChatChoice(
  document: ChatTreeDocument,
  menuId: string,
  choiceId: string,
  patch: { next?: string; when?: ChatCondition | null }
): ChatTreeDocument {
  const menu = requireMenu(document, menuId);
  if (!menu.choices.some((choice) => choice.id === choiceId)) {
    throw new Error(`Node "${menuId}" has no choice "${choiceId}"`);
  }
  return setChatNode(document, menuId, {
    ...menu,
    choices: menu.choices.map((choice) => {
      if (choice.id !== choiceId) return choice;
      const { when: _when, ...rest } = choice;
      const when = patch.when === undefined ? choice.when : patch.when;
      return {
        ...rest,
        next: patch.next ?? choice.next,
        ...(when ? { when } : {}),
      };
    }),
  });
}

/**
 * Sets who sees one line of a node (`when: null` = everyone). The node keeps its id and its
 * other lines; the engine leaves the line out when the condition is false.
 *
 * @param document - Draft
 * @param nodeId - Node with lines (message, menu, action, ask, prompt)
 * @param line - Position in the node's `text` (0 for a single text)
 * @param when - Condition
 * @returns New document
 * @throws On an unknown node or line
 */
export function setChatTextCondition(
  document: ChatTreeDocument,
  nodeId: string,
  line: number,
  when: ChatCondition | null
): ChatTreeDocument {
  const node = requireNode(document, nodeId);
  if (node.kind === 'resolve' || node.text === undefined) {
    throw new Error(`Node "${nodeId}" has no text lines`);
  }
  const lines: readonly ChatText[] =
    'key' in node.text ? [node.text] : node.text;
  const current = lines[line];
  if (!current) throw new Error(`Node "${nodeId}" has no line ${line}`);
  const { when: _previous, ...rest } = current;
  const updated: ChatText = when ? { ...rest, when } : rest;
  if ('key' in node.text || node.kind === 'action') {
    return setChatNode(document, nodeId, { ...node, text: updated });
  }
  return setChatNode(document, nodeId, {
    ...node,
    text: lines.map((text, i) => (i === line ? updated : text)),
  });
}

// =============================================================================
// Roots
// =============================================================================

const withRoots = (document: ChatTreeDocument, roots: readonly ChatRoot[]) =>
  withTree(document, { ...document.tree, roots });

/**
 * Adds a root (entry point) at the end. Roots run in order: the first whose condition holds starts.
 *
 * @param document - Draft
 * @param nodeId - Start node
 * @returns New document
 */
export function addChatRoot(
  document: ChatTreeDocument,
  nodeId: string
): ChatTreeDocument {
  requireNode(document, nodeId);
  return withRoots(document, [...document.tree.roots, { node: nodeId }]);
}

/**
 * Removes the root at `index`.
 *
 * @param document - Draft
 * @param index - Root position
 * @returns New document
 */
export function removeChatRoot(
  document: ChatTreeDocument,
  index: number
): ChatTreeDocument {
  return withRoots(
    document,
    document.tree.roots.filter((_, i) => i !== index)
  );
}

/**
 * Moves the root at `index` up (`-1`) or down (`1`).
 *
 * @param document - Draft
 * @param index - Root position
 * @param offset - `-1` or `1`
 * @returns New document
 */
export function moveChatRoot(
  document: ChatTreeDocument,
  index: number,
  offset: -1 | 1
): ChatTreeDocument {
  return withRoots(document, moveItem(document.tree.roots, index, offset));
}

/**
 * Sets who a root applies to (`when: null` = everyone).
 *
 * @param document - Draft
 * @param index - Root position
 * @param when - Condition
 * @returns New document
 */
export function setChatRootCondition(
  document: ChatTreeDocument,
  index: number,
  when: ChatCondition | null
): ChatTreeDocument {
  return withRoots(
    document,
    document.tree.roots.map((root, i) =>
      i === index ? { node: root.node, ...(when ? { when } : {}) } : root
    )
  );
}

// =============================================================================
// Texts
// =============================================================================

/**
 * Removes, in every language, the texts no step uses and no lookup of `contract` declares
 * (`findUnreferencedChatTexts`: they would never ship and they block publishing). Returns the
 * same document when there is none.
 *
 * @param document - Draft
 * @param contract - Host contract (its lookups' `texts`)
 * @returns New document
 */
export function removeUnreferencedChatTexts(
  document: ChatTreeDocument,
  contract: ChatHostContract
): ChatTreeDocument {
  const unused = new Set(findUnreferencedChatTexts(document, contract));
  if (unused.size === 0) return document;
  const messages: Record<string, Record<string, string>> = {};
  for (const [language, texts] of Object.entries(document.messages)) {
    messages[language] = Object.fromEntries(
      Object.entries(texts).filter(([key]) => !unused.has(key))
    );
  }
  return { ...document, messages };
}
