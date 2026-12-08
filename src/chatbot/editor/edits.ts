// packages/features/ai/src/chatbot/editor/edits.ts

/**
 * @fileoverview Chat tree edits
 * @description Pure, immutable edits of a `ChatTreeDocument` (the editor store applies them to its
 * draft): texts with the placeholder guard, nodes, buttons (choices), the welcome step of each level, the scope lines and
 * the replies the tree rewords. Every function
 * returns a new document and throws on an invalid edit (unknown node, taken id): the store turns
 * that into a visible error. No React.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatAudience,
  ChatHostContract,
  ChatChoice,
  ChatCondition,
  ChatMenuNode,
  ChatNode,
  ChatNodeKind,
  ChatReplyId,
  ChatText,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';
import { AI_TIERS, CHAT_AUDIENCES, CHAT_TEXT_WORDINGS_MAX } from '@donotdev/core';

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

/** Something in the tree that points to a node. */
export type ChatNodeReference =
  | { kind: 'welcome'; level: ChatAudience }
  | { kind: 'node'; nodeId: string; via: string }
  | { kind: 'intent'; intentId: string }
  | { kind: 'fallback' };

/**
 * Everything that points to a node: the welcome steps, other nodes' links (choices, next, onError), intents,
 * the tree's `fallback`.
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
  for (const level of CHAT_AUDIENCES) {
    if (tree.welcome[level] === nodeId) refs.push({ kind: 'welcome', level });
  }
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
  if (tree.fallback === nodeId) refs.push({ kind: 'fallback' });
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
  /** Contract source a new propose step searches. */
  source?: string;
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
    case 'prompt':
      node = {
        kind,
        text,
        answer: 'answer',
        intent: { key: freeTextKey(document, `${nodeId}.intent`) },
        next: '',
      };
      break;
    case 'resolve':
      node = {
        kind,
        resolver: defaults.resolver ?? '',
        level: 'L2',
        pending: { key: freeTextKey(document, `${nodeId}.pending`) },
      };
      break;
    case 'propose':
      node = {
        kind,
        source: defaults.source ?? '',
        text,
        intent: { key: freeTextKey(document, `${nodeId}.intent`) },
        results: { key: freeTextKey(document, `${nodeId}.results`) },
        followUp: { key: freeTextKey(document, `${nodeId}.followUp`) },
        none: { key: freeTextKey(document, `${nodeId}.none`) },
        level: 'L3',
      };
      break;
    case 'generate':
      node = {
        kind,
        instructions: [{ key: freeTextKey(document, `${nodeId}.instructions`) }],
        sources: [],
        tier: AI_TIERS.FAST.id,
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
    case 'prompt':
      return node.next === nodeId ? { ...node, next: '' } : node;
    case 'resolve':
      return {
        ...node,
        next: node.next === nodeId ? undefined : node.next,
        onError: node.onError === nodeId ? undefined : node.onError,
      };
    case 'propose':
      return {
        ...node,
        noneNext: node.noneNext === nodeId ? undefined : node.noneNext,
        onError: node.onError === nodeId ? undefined : node.onError,
      };
    case 'generate':
      return {
        ...node,
        next: node.next === nodeId ? undefined : node.next,
        onError: node.onError === nodeId ? undefined : node.onError,
      };
  }
}

/**
 * Removes a node. A node still referenced is refused unless `clearReferences`: then the welcome
 * entries and intents pointing to it are removed, menu buttons pointing to it are removed, optional `next`
 * and `onError` links and the tree's `fallback` are dropped and a prompt's `next` is emptied, so
 * validation shows what to rewire. Its texts stay in `messages`: once no step uses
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
  const { fallback, ...rest } = document.tree;
  const tree: ChatTree = {
    ...rest,
    ...(fallback !== undefined && fallback !== nodeId ? { fallback } : {}),
    welcome: Object.fromEntries(
      Object.entries(document.tree.welcome).filter(([, node]) => node !== nodeId)
    ),
    nodes,
    ...(document.tree.intents
      ? {
          intents: document.tree.intents.filter(
            (intent) => intent.next !== nodeId
          ),
        }
      : {}),
  };
  return withTree(document, tree);
}

/**
 * Sets where the conversation goes when it has nowhere to go (`ChatTree.fallback`); undefined
 * removes it (the hand-over again).
 *
 * @param document - Draft
 * @param target - A node of the tree, or undefined
 * @returns New document
 * @throws On an unknown node
 */
export function setChatFallback(
  document: ChatTreeDocument,
  target: string | undefined
): ChatTreeDocument {
  const { fallback: _fallback, ...tree } = document.tree;
  if (target === undefined) return withTree(document, tree);
  requireNode(document, target);
  return withTree(document, { ...tree, fallback: target });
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
 * @param nodeId - Node with lines (message, menu, action, prompt, propose)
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
  return updateChatLine(document, nodeId, line, (current) => {
    const { when: _previous, ...rest } = current;
    return when ? { ...rest, when } : rest;
  });
}

/**
 * Replaces one line of a node (`text`, one or many) with `update(line)`; the node keeps its id and
 * its other lines.
 *
 * @throws On an unknown node or line
 */
function updateChatLine(
  document: ChatTreeDocument,
  nodeId: string,
  line: number,
  update: (current: ChatText) => ChatText
): ChatTreeDocument {
  const node = requireNode(document, nodeId);
  if (node.kind === 'resolve' || node.kind === 'generate' || node.text === undefined) {
    throw new Error(`Node "${nodeId}" has no text lines`);
  }
  const lines: readonly ChatText[] =
    'key' in node.text ? [node.text] : node.text;
  const current = lines[line];
  if (!current) throw new Error(`Node "${nodeId}" has no line ${line}`);
  const updated = update(current);
  if ('key' in node.text || node.kind === 'action') {
    return setChatNode(document, nodeId, { ...node, text: updated });
  }
  return setChatNode(document, nodeId, {
    ...node,
    text: lines.map((text, i) => (i === line ? updated : text)),
  });
}

/**
 * Adds another wording to one line of a node (`ChatText.alt`): a new key (`<key>-alt`, made
 * free), its texts empty until written (publishing asks for them: `missingText`). At most
 * `CHAT_TEXT_WORDINGS_MAX` wordings.
 *
 * @param document - Draft
 * @param nodeId - Node with lines
 * @param line - Position in the node's `text`
 * @returns New document
 * @throws On an unknown node or line, or a line that already has every wording
 */
export function addChatTextWording(
  document: ChatTreeDocument,
  nodeId: string,
  line: number
): ChatTreeDocument {
  return updateChatLine(document, nodeId, line, (current) => {
    const alt = current.alt ?? [];
    if (alt.length + 1 >= CHAT_TEXT_WORDINGS_MAX) {
      throw new Error(
        `Line ${line} of node "${nodeId}" already has ${CHAT_TEXT_WORDINGS_MAX} wordings`
      );
    }
    return { ...current, alt: [...alt, freeTextKey(document, `${current.key}-alt`)] };
  });
}

/**
 * Removes one other wording (`key`, one of the line's `alt`) from a line of a node. Its texts
 * stay until "remove unused texts".
 *
 * @param document - Draft
 * @param nodeId - Node with lines
 * @param line - Position in the node's `text`
 * @param key - The wording's key
 * @returns New document
 * @throws On an unknown node, line or wording
 */
export function removeChatTextWording(
  document: ChatTreeDocument,
  nodeId: string,
  line: number,
  key: string
): ChatTreeDocument {
  return updateChatLine(document, nodeId, line, (current) => {
    if (!current.alt?.includes(key)) {
      throw new Error(`Line ${line} of node "${nodeId}" has no wording "${key}"`);
    }
    const { alt, ...rest } = current;
    const left = alt.filter((k) => k !== key);
    return left.length > 0 ? { ...rest, alt: left } : rest;
  });
}

// =============================================================================
// Welcome
// =============================================================================

/**
 * Sets a level's welcome step (`undefined`: none, the level starts on the nearest lower level's).
 *
 * @param document - Draft
 * @param level - Level (`CHAT_AUDIENCES`)
 * @param nodeId - Existing node, or undefined
 * @returns New document
 * @throws On a missing node
 */
export function setChatWelcome(
  document: ChatTreeDocument,
  level: ChatAudience,
  nodeId: string | undefined
): ChatTreeDocument {
  if (nodeId !== undefined) requireNode(document, nodeId);
  const { [level]: _previous, ...others } = document.tree.welcome;
  return withTree(document, {
    ...document.tree,
    welcome: nodeId === undefined ? others : { ...others, [level]: nodeId },
  });
}

/**
 * A draft whose tree has these lines as its `scope` (none: no `scope`).
 */
function withScope(document: ChatTreeDocument, scope: readonly ChatText[]): ChatTreeDocument {
  const { scope: _previous, ...tree } = document.tree;
  return { ...document, tree: scope.length > 0 ? { ...tree, scope } : tree };
}

/**
 * Adds a line at the end of the tree's `scope` (what the bot does): a new key (`scope.<n>`, made
 * free), its texts empty until written (publishing asks for them: `missingText`).
 *
 * @param document - Draft
 * @returns New document
 */
export function addChatScopeLine(document: ChatTreeDocument): ChatTreeDocument {
  const scope = document.tree.scope ?? [];
  const key = freeTextKey(document, `scope.${scope.length + 1}`);
  return withScope(document, [...scope, { key }]);
}

/**
 * Removes the scope line at `index` (its texts stay until « remove unused texts »).
 *
 * @param document - Draft
 * @param index - Line position
 * @returns New document
 */
export function removeChatScopeLine(
  document: ChatTreeDocument,
  index: number
): ChatTreeDocument {
  return withScope(
    document,
    (document.tree.scope ?? []).filter((_, i) => i !== index)
  );
}

/**
 * Sets who reads one scope line (`when: null` = everyone).
 *
 * @param document - Draft
 * @param index - Line position
 * @param when - Condition
 * @returns New document
 * @throws On an unknown line
 */
export function setChatScopeCondition(
  document: ChatTreeDocument,
  index: number,
  when: ChatCondition | null
): ChatTreeDocument {
  const scope = document.tree.scope ?? [];
  const current = scope[index];
  if (!current) throw new Error(`Chat editor: no scope line ${index}`);
  const { when: _previous, ...line } = current;
  return withScope(
    document,
    scope.map((text, i) => (i === index ? (when ? { ...line, when } : line) : text))
  );
}

/**
 * A draft whose tree has these reply lines (none: no `replies`).
 */
function withReplies(document: ChatTreeDocument, replies: ChatTree['replies']): ChatTreeDocument {
  const { replies: _previous, ...tree } = document.tree;
  return {
    ...document,
    tree: replies && Object.keys(replies).length > 0 ? { ...tree, replies } : tree,
  };
}

/**
 * Gives an engine reply the tree's own wording (`tree.replies`): one line, a new key
 * (`replies.<id>`, made free), its texts empty until written (publishing asks for them in every
 * language: `missingText`). Returns the same document when the tree already rewords it.
 *
 * @param document - Draft
 * @param replyId - Engine reply (`CHAT_REPLIES`)
 * @returns New document
 */
export function addChatReply(
  document: ChatTreeDocument,
  replyId: ChatReplyId
): ChatTreeDocument {
  if (document.tree.replies?.[replyId]) return document;
  const key = freeTextKey(document, `replies.${replyId}`);
  return withReplies(document, { ...document.tree.replies, [replyId]: [{ key }] });
}

/**
 * Gives an engine reply back its framework lines: removes it from `tree.replies` (its texts stay
 * until « remove unused texts »).
 *
 * @param document - Draft
 * @param replyId - Engine reply (`CHAT_REPLIES`)
 * @returns New document
 */
export function removeChatReply(
  document: ChatTreeDocument,
  replyId: ChatReplyId
): ChatTreeDocument {
  const { [replyId]: _removed, ...replies } = document.tree.replies ?? {};
  return withReplies(document, replies);
}

/**
 * Gives a prompt without an intent (a stored tree from before `ChatPromptNode.intent` was
 * required) an intent key to fill in, `<nodeId>.intent`. Returns the same document when the
 * prompt already has one.
 *
 * @param document - Draft
 * @param nodeId - Existing prompt node
 * @returns New document
 * @throws On a missing node or a node that is not a prompt
 */
export function addChatPromptIntent(
  document: ChatTreeDocument,
  nodeId: string
): ChatTreeDocument {
  const node = requireNode(document, nodeId);
  if (node.kind !== 'prompt') throw new Error(`Chat editor: node "${nodeId}" is not a prompt`);
  // A stored tree can lack it: the type requires it.
  if (node.intent?.key) return document;
  const intent = { key: freeTextKey(document, `${nodeId}.intent`) };
  return withNodes(document, { ...document.tree.nodes, [nodeId]: { ...node, intent } });
}

/**
 * Gives an action step a button title to fill in (`<nodeId>.label`: its offer's button, and every
 * hand-over button when it runs the hand-over action). Returns the same document when it has one.
 *
 * @param document - Draft
 * @param nodeId - Existing action node
 * @returns New document
 * @throws On a missing node or a node that is not an action
 */
export function addChatActionLabel(
  document: ChatTreeDocument,
  nodeId: string
): ChatTreeDocument {
  const node = requireNode(document, nodeId);
  if (node.kind !== 'action') throw new Error(`Chat editor: node "${nodeId}" is not an action`);
  if (node.label) return document;
  const label = { key: freeTextKey(document, `${nodeId}.label`) };
  return withNodes(document, { ...document.tree.nodes, [nodeId]: { ...node, label } });
}

/**
 * Gives a generate step one more text to fill in: an instruction line (`<nodeId>.instructions`)
 * or a source (`<nodeId>.source`, a tree text the model may use).
 *
 * @param document - Draft
 * @param nodeId - Existing generate node
 * @param part - `instructions` or `sources`
 * @returns New document
 * @throws On a missing node or a node that is not a generate step
 */
export function addChatGenerateText(
  document: ChatTreeDocument,
  nodeId: string,
  part: 'instructions' | 'sources'
): ChatTreeDocument {
  const node = requireNode(document, nodeId);
  if (node.kind !== 'generate') {
    throw new Error(`Chat editor: node "${nodeId}" is not a generate step`);
  }
  const next: ChatNode =
    part === 'instructions'
      ? {
          ...node,
          instructions: [
            ...node.instructions,
            { key: freeTextKey(document, `${nodeId}.instructions`) },
          ],
        }
      : { ...node, sources: [...node.sources, freeTextKey(document, `${nodeId}.source`)] };
  return withNodes(document, { ...document.tree.nodes, [nodeId]: next });
}

/**
 * Removes one instruction line or source of a generate step (its texts stay until « remove
 * unused texts »).
 *
 * @param document - Draft
 * @param nodeId - Existing generate node
 * @param part - `instructions` or `sources`
 * @param key - Text key of the line or source
 * @returns New document
 * @throws On a missing node or a node that is not a generate step
 */
export function removeChatGenerateText(
  document: ChatTreeDocument,
  nodeId: string,
  part: 'instructions' | 'sources',
  key: string
): ChatTreeDocument {
  const node = requireNode(document, nodeId);
  if (node.kind !== 'generate') {
    throw new Error(`Chat editor: node "${nodeId}" is not a generate step`);
  }
  const next: ChatNode =
    part === 'instructions'
      ? { ...node, instructions: node.instructions.filter((line) => line.key !== key) }
      : { ...node, sources: node.sources.filter((source) => source !== key) };
  return withNodes(document, { ...document.tree.nodes, [nodeId]: next });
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
