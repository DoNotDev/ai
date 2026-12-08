// packages/features/ai/src/chatbot/document.ts

/**
 * @fileoverview Chat tree documents
 * @description A bot's tree and texts as one stored row (`ChatTreeDocument`): the runtime path
 * (register the texts as the tenant namespace bundle, build the tenant the engine runs) and the
 * checks an editor runs before publishing (tree problems, contract and audience cuts, missing
 * texts, dropped placeholders). Storage is `ChatTreeStore` (`@donotdev/core`), implemented by a
 * provider.
 * No React, no window: runs anywhere.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_APP_PARAM, CHAT_BUTTON_TITLE_MAX, CHAT_TREE_VERSION } from '@donotdev/core';
import type {
  ChatHostContract,
  ChatNode,
  ChatTenant,
  ChatText,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';

import { validateChatAudiences } from './audience';
import { validateTreeIssues } from './validateTree';
import type { ChatTreeContractCheck, ChatTreeIssue } from './validateTree';

// =============================================================================
// Runtime
// =============================================================================

/**
 * What {@link registerChatTreeMessages} needs from an i18n instance: i18next's
 * `addResourceBundle` (the `i18n` returned by `useTranslation()` of `@donotdev/core`).
 */
export interface ChatI18nBundleTarget {
  addResourceBundle(
    language: string,
    namespace: string,
    resources: Record<string, string>,
    deep?: boolean,
    overwrite?: boolean
  ): unknown;
}

/**
 * Registers a document's texts as its namespace bundle, one per language (deep merge, document
 * wins), so `t('<namespace>:<key>')` returns the published copy. Keys stay flat: i18next finds
 * `menu.title` in `{ 'menu.title': '…' }`. Call it before the widget renders the tenant; React
 * components bound to the instance re-render when a bundle is added.
 *
 * @param document - Published (or draft, for a preview) document
 * @param i18n - The app's i18next instance
 */
export function registerChatTreeMessages(
  document: ChatTreeDocument,
  i18n: ChatI18nBundleTarget
): void {
  for (const [language, texts] of Object.entries(document.messages)) {
    i18n.addResourceBundle(
      language,
      document.namespace,
      { ...texts },
      true,
      true
    );
  }
}

/**
 * The tenant a document describes, for `createChatEngine` / `ChatBot`, with `treeVersion` =
 * `document.version` (copied on every turn record). Register its texts first
 * ({@link registerChatTreeMessages}).
 *
 * @param document - Tree document
 * @returns Tenant (id, namespace, tree, config)
 */
export function chatTenantFromDocument(document: ChatTreeDocument): ChatTenant {
  return {
    id: document.tenantId,
    namespace: document.namespace,
    tree: document.tree,
    ...(document.config ? { config: document.config } : {}),
    treeVersion: document.version,
  };
}

/**
 * The document a bot starts from when nothing is stored (no draft, no published version): no
 * welcome step, no node, one `scope` line to write (`scope.1`: what the bot does, required once
 * the tree takes typed text), no text, version `0` (never published), namespace = bot id. The
 * editor shows it empty; the first publish stores version 1. The database is the single source of a
 * tree: there is no code-side starting tree.
 *
 * @param bot - Bot id (`appConfig.ai.chatbot.bot`)
 * @returns Empty, unpublished document
 */
export function createEmptyChatTreeDocument(bot: string): ChatTreeDocument {
  return {
    tenantId: bot,
    namespace: bot,
    version: 0,
    tree: { version: CHAT_TREE_VERSION, welcome: {}, nodes: {}, scope: [{ key: 'scope.1' }] },
    messages: {},
  };
}

// =============================================================================
// Texts of a tree
// =============================================================================

/** Where a text is used in the tree. */
export interface ChatTextUse {
  /** The text (key and runtime params). */
  text: ChatText;
  /** Owning node; absent for tree-level texts (intents, scope, replies). */
  nodeId?: string;
  /** Owning choice (menu buttons: their label). */
  choiceId?: string;
  /** Owning global intent (its `intent`); then there is no `nodeId`. */
  intentId?: string;
  /** Owning reply of `tree.replies` (`role: 'reply'`, and its `alt` wordings). */
  replyId?: string;
  /**
   * Part of the node it fills: `text`, `label`, `intent`, `pending`, `placeholder`, a propose
   * step's `groupText`, `results`, `followUp`, `none`, a generate step's `instructions` (one per line)
   * and `source` (one per source key), or `alt`: another wording of a said line
   * (`ChatText.alt`; `text` carries the alt key and the line's params). Tree-level: `intent`,
   * `scope` (a line of `tree.scope`), `reply` (a line of `tree.replies`), and their `alt`.
   */
  role: string;
  /**
   * Node lines (`role: 'text'`), scope and reply lines, and their `alt` wordings: position in the
   * list (0 for a single text).
   */
  line?: number;
}

/** Normalises the one-or-many text fields of a node. */
const textList = (
  text: ChatText | readonly ChatText[] | undefined
): readonly ChatText[] =>
  text === undefined ? [] : 'key' in text ? [text] : text;

/**
 * Texts of one node, in display order.
 *
 * @param nodeId - Node id
 * @param node - Node
 * @returns Text uses
 */
export function getNodeTextUses(nodeId: string, node: ChatNode): ChatTextUse[] {
  const uses: ChatTextUse[] = [];
  const add = (text: ChatText | undefined, role: string, choiceId?: string) => {
    if (text)
      uses.push({ text, nodeId, role, ...(choiceId ? { choiceId } : {}) });
  };
  /** The other wordings of a said line (`ChatText.alt`), right after it. */
  const addAlt = (text: ChatText, line?: number) => {
    for (const key of text.alt ?? []) {
      uses.push({
        text: { key, ...(text.params ? { params: text.params } : {}) },
        nodeId,
        role: 'alt',
        ...(line === undefined ? {} : { line }),
      });
    }
  };
  const addLines = (text: ChatText | readonly ChatText[] | undefined) =>
    textList(text).forEach((line, index) => {
      uses.push({ text: line, nodeId, role: 'text', line: index });
      addAlt(line, index);
    });
  switch (node.kind) {
    case 'message':
      addLines(node.text);
      break;
    case 'menu':
      addLines(node.text);
      for (const choice of node.choices) {
        add(choice.label, 'label', choice.id);
      }
      break;
    case 'action':
      addLines(node.text);
      add(node.label, 'label');
      break;
    case 'prompt':
      addLines(node.text);
      add(node.placeholder, 'placeholder');
      add(node.intent, 'intent');
      break;
    case 'resolve':
      add(node.pending, 'pending');
      if (node.pending) addAlt(node.pending);
      break;
    case 'generate':
      for (const line of node.instructions) add(line, 'instructions');
      for (const key of node.sources) add({ key }, 'source');
      break;
    case 'propose': {
      addLines(node.text);
      add(node.placeholder, 'placeholder');
      add(node.intent, 'intent');
      // Said lines; `group` and `count` are filled at runtime (declared as params here).
      const said: [ChatText | undefined, string][] = [
        [node.pending, 'pending'],
        [
          node.groupText && {
            ...node.groupText,
            params: { ...node.groupText.params, group: '' },
          },
          'groupText',
        ],
        [{ ...node.results, params: { ...node.results.params, count: 0 } }, 'results'],
        [node.followUp, 'followUp'],
        [node.none, 'none'],
      ];
      for (const [text, role] of said) {
        add(text, role);
        if (text) addAlt(text);
      }
      break;
    }
  }
  return uses;
}

/**
 * Every text the tree uses (nodes in order, then intents, the scope lines and the replies' lines,
 * each line followed by its `alt` wordings).
 *
 * @param tree - Tree
 * @returns Text uses
 */
export function getTreeTextUses(tree: ChatTree): ChatTextUse[] {
  const uses: ChatTextUse[] = [];
  for (const [id, node] of Object.entries(tree.nodes)) {
    uses.push(...getNodeTextUses(id, node));
  }
  for (const intent of tree.intents ?? []) {
    uses.push({ text: intent.intent, intentId: intent.id, role: 'intent' });
  }
  const addLines = (
    lines: readonly ChatText[],
    role: string,
    owner: Pick<ChatTextUse, 'replyId'>
  ) =>
    lines.forEach((line, index) => {
      uses.push({ text: line, role, line: index, ...owner });
      for (const key of line.alt ?? []) {
        uses.push({
          text: { key, ...(line.params ? { params: line.params } : {}) },
          role: 'alt',
          line: index,
          ...owner,
        });
      }
    });
  addLines(tree.scope ?? [], 'scope', {});
  for (const [replyId, lines] of Object.entries(tree.replies ?? {})) {
    addLines(lines ?? [], 'reply', { replyId });
  }
  return uses;
}

// =============================================================================
// Texts that belong together: plural forms, lookup texts
// =============================================================================

/** i18next plural suffixes (cardinal and ordinal): `key_one`, `key_ordinal_few`… */
const PLURAL_SUFFIX = /_(?:ordinal_)?(?:zero|one|two|few|many|other)$/;

/**
 * The key a message key belongs to: itself, or for a plural form (`items_one`, `items_other`,
 * `items_ordinal_two`) its base key (`items`).
 *
 * @param key - Message key
 * @returns Base key
 */
export const chatTextBaseKey = (key: string): string =>
  key.replace(PLURAL_SUFFIX, '');

/**
 * The texts of a key in one language: the key's own text, else its plural forms (`key_one`,
 * `key_other`…; a text said with a count may have only those).
 *
 * @param messages - One language of the document
 * @param key - Text key
 * @returns Texts (empty: none)
 */
export function chatTextForms(
  messages: Readonly<Record<string, string>>,
  key: string
): string[] {
  const own = messages[key];
  if (own !== undefined) return [own];
  return Object.entries(messages)
    .filter(([form]) => form !== key && chatTextBaseKey(form) === key)
    .map(([, text]) => text);
}

/**
 * Text keys the contract's lookups declare (`ChatContractLookup.texts`), of every lookup or of
 * the ones named.
 *
 * @param contract - Host contract parts (absent: none)
 * @param lookups - Lookup names to keep (absent: every lookup)
 * @returns Declared keys
 */
export function getLookupTextKeys(
  contract: ChatTreeContractCheck | undefined,
  lookups?: ReadonlySet<string>
): Set<string> {
  const keys = new Set<string>();
  for (const lookup of contract?.lookups ?? []) {
    if (lookups && !lookups.has(lookup.name)) continue;
    for (const key of lookup.texts ?? []) keys.add(key);
  }
  return keys;
}

/**
 * Message keys of a document that no tree text uses and no lookup of the contract declares
 * (plural forms counted with their key), once each, in document order. They are never shipped
 * (`cutChatMessages`) and block publishing (`unreferencedText`).
 *
 * @param document - Document
 * @param contract - Host contract (its lookups' `texts`)
 * @returns Unreferenced keys
 */
export function findUnreferencedChatTexts(
  document: ChatTreeDocument,
  contract: ChatTreeContractCheck | undefined
): string[] {
  const used = new Set(getTreeTextUses(document.tree).map((use) => use.text.key));
  const declared = getLookupTextKeys(contract);
  const found = new Set<string>();
  for (const texts of Object.values(document.messages)) {
    for (const key of Object.keys(texts)) {
      const base = chatTextBaseKey(key);
      if (!used.has(base) && !declared.has(base) && !used.has(key) && !declared.has(key))
        found.add(key);
    }
  }
  return [...found];
}

/**
 * Whether a key quotes another namespace (`faq:shipping.answer`): its text lives in that
 * namespace, not in the document (read-only in the editor).
 *
 * @param key - `ChatText.key`
 */
export const isQuotedChatKey = (key: string): boolean => key.includes(':');

// =============================================================================
// Placeholders
// =============================================================================

const PLACEHOLDER = /\{\{\s*([^\s,}]+)[^}]*\}\}/g;

/**
 * Names of the `{{placeholders}}` of a text (`{{name}}`, `{{carriers, list(type: disjunction)}}`
 * → `name`, `carriers`), in order, without duplicates.
 *
 * @param text - Translated text
 * @returns Placeholder names
 */
export function getTextPlaceholders(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * Placeholders an edit dropped: those of the original text missing from the edited one. Live
 * values fill them at runtime, so an edit may move them but never remove them.
 *
 * @param original - Text before the edit
 * @param edited - Text after the edit
 * @returns Dropped placeholder names (empty = the edit keeps them all)
 */
export function findDroppedPlaceholders(
  original: string,
  edited: string
): string[] {
  const kept = getTextPlaceholders(edited);
  return getTextPlaceholders(original).filter((name) => !kept.includes(name));
}

/**
 * Placeholders a key's text must keep in one language: those of its text in `base` (the
 * published document) in that language, else in any language of `base` (a language the
 * base did not have yet), plus the `params` the tree passes to that key.
 *
 * @param base - Document the draft started from
 * @param tree - Tree being edited (its `ChatText.params`)
 * @param language - Language edited
 * @param key - Text key
 * @returns Required placeholder names
 */
export function getRequiredPlaceholders(
  base: ChatTreeDocument | null,
  tree: ChatTree,
  language: string,
  key: string
): string[] {
  const names = new Set<string>();
  const original = base?.messages[language]?.[key];
  if (original !== undefined) {
    getTextPlaceholders(original).forEach((name) => names.add(name));
  } else if (base) {
    for (const texts of Object.values(base.messages)) {
      const text = texts[key];
      if (text !== undefined)
        getTextPlaceholders(text).forEach((name) => names.add(name));
    }
  }
  for (const use of getTreeTextUses(tree)) {
    if (use.text.key === key)
      Object.keys(use.text.params ?? {}).forEach((name) => names.add(name));
  }
  return [...names];
}

// =============================================================================
// Document checks
// =============================================================================

/** Whether every part of the host contract is given (the audience cut can run). */
const isFullContract = (
  contract: ChatTreeContractCheck | undefined
): contract is ChatHostContract =>
  contract !== undefined &&
  contract.facts !== undefined &&
  contract.params !== undefined &&
  contract.actions !== undefined &&
  contract.lookups !== undefined &&
  contract.cards !== undefined;

/**
 * Problems that block publishing a document: every {@link validateTreeIssues} problem against the
 * contract, plus each tree text (tenant namespace) without a non-empty text in a language of the
 * document (scope and reply lines included: a reply the tree rewords has its lines in every
 * language; a generate step's source that is no text in any language is `generateSource`), plus each button title (menu choice label) longer than `CHAT_BUTTON_TITLE_MAX` (40)
 * characters in a language (`buttonTitle`), plus (when `contract.params` is given) each `{{placeholder}}` of a tree text that is
 * neither a live value (the contract's, and the bot's `{{app}}`, `CHAT_APP_PARAM`) nor one of
 * that text's own `params` (`unknownPlaceholder`; in a generate step's text, a contract param is
 * `generateParam` and an app text `generateSource`), plus (when
 * `contract.lookups` is given) each message key no step uses and no lookup declares
 * (`unreferencedText`, {@link findUnreferencedChatTexts}), plus (when `contract.nodes` is
 * given) each node id the app's code jumps to that the tree lacks (`missingNode`). With a full
 * contract, also the contract's own problems and every problem of each used audience's cut
 * tree (`validateChatAudiences`, tagged with `audience`). Quoted keys (`ns:key`) are not checked:
 * their namespace owns them.
 *
 * @param document - Document to check
 * @param contract - Host contract (parts); default: the document's own
 * @returns Problems, tied to their node when they have one
 */
export function validateChatTreeDocument(
  document: ChatTreeDocument,
  contract: ChatTreeContractCheck | undefined = document.contract
): ChatTreeIssue[] {
  const issues = validateTreeIssues(document.tree, contract);
  // Node ids the app's code jumps to: checked on the full tree (an audience's cut may drop them).
  for (const node of contract?.nodes ?? []) {
    if (!Object.hasOwn(document.tree.nodes, node)) {
      issues.push({
        code: 'missingNode',
        message: `The app jumps to node "${node}" (contract nodes), which the tree does not have`,
        params: { node },
      });
    }
  }
  const languages = Object.keys(document.messages);
  if (languages.length === 0) {
    issues.push({
      code: 'noLanguage',
      message: 'Document has no language',
      params: {},
    });
  }
  // One check per node and key; the text's own params are those of every use there.
  const uses = new Map<
    string,
    { nodeId?: string; key: string; params: Set<string> }
  >();
  for (const use of getTreeTextUses(document.tree)) {
    const key = use.text.key;
    if (isQuotedChatKey(key)) continue;
    const id = `${use.nodeId ?? ''}\n${key}`;
    const entry = uses.get(id) ?? {
      ...(use.nodeId ? { nodeId: use.nodeId } : {}),
      key,
      params: new Set<string>(),
    };
    Object.keys(use.text.params ?? {}).forEach((name) =>
      entry.params.add(name)
    );
    uses.set(id, entry);
  }
  // Button titles (menu choice labels): `CHAT_BUTTON_TITLE_MAX`, in every language.
  const titles = new Map<string, { nodeId: string; choiceId: string }>();
  for (const use of getTreeTextUses(document.tree)) {
    if (use.role !== 'label' || use.nodeId === undefined || use.choiceId === undefined) continue;
    if (isQuotedChatKey(use.text.key)) continue;
    titles.set(`${use.nodeId}\n${use.text.key}`, { nodeId: use.nodeId, choiceId: use.choiceId });
  }
  for (const [id, { nodeId, choiceId }] of titles) {
    const key = id.slice(id.indexOf('\n') + 1);
    for (const language of languages) {
      const text = document.messages[language]?.[key];
      if (text === undefined || text.length <= CHAT_BUTTON_TITLE_MAX) continue;
      issues.push({
        code: 'buttonTitle',
        message: `Node "${nodeId}" button "${choiceId}" title in "${language}" has ${text.length} characters (at most ${CHAT_BUTTON_TITLE_MAX})`,
        params: { id: choiceId, key, language, length: text.length, max: CHAT_BUTTON_TITLE_MAX },
        nodeId,
      });
    }
  }
  const live = contract?.params && [
    ...contract.params.map((param) => param.name),
    CHAT_APP_PARAM,
  ];
  // A generate step's sources: each a text of the document (else `generateSource`, not one `missingText` per language).
  const sources = new Set<string>();
  // A generate step's texts: the generate function renders them from the release (the bot's texts, `{{app}}`, their own params).
  const generated = new Set<string>();
  for (const [nodeId, node] of Object.entries(document.tree.nodes)) {
    if (node.kind !== 'generate') continue;
    node.sources.forEach((key) => sources.add(`${nodeId}\n${key}`));
    for (const key of [...node.instructions.map((line) => line.key), ...node.sources]) {
      generated.add(`${nodeId}\n${key}`);
      if (!isQuotedChatKey(key)) continue;
      issues.push({
        code: 'generateSource',
        message: `Node "${nodeId}" free-answer text "${key}" is an app text: the generate function reads only the bot's texts`,
        params: { key },
        nodeId,
      });
    }
  }
  for (const { nodeId, key, params } of uses.values()) {
    const owner = nodeId ? `Node "${nodeId}"` : 'Tree';
    const at = nodeId ? { nodeId } : {};
    if (
      sources.has(`${nodeId ?? ''}\n${key}`) &&
      languages.every((language) => chatTextForms(document.messages[language] ?? {}, key).length === 0)
    ) {
      issues.push({
        code: 'generateSource',
        message: `${owner} source "${key}" is no text of the document`,
        params: { key },
        ...at,
      });
      continue;
    }
    for (const language of languages) {
      const texts = chatTextForms(document.messages[language] ?? {}, key);
      const text = texts.find((form) => form.trim() !== '');
      if (text === undefined) {
        issues.push({
          code: 'missingText',
          message: `${owner} text "${key}" is missing in "${language}"`,
          params: { key, language },
          ...at,
        });
        continue;
      }
      if (!live) continue;
      for (const name of new Set(texts.flatMap(getTextPlaceholders))) {
        if (params.has(name) || name === CHAT_APP_PARAM) continue;
        if (live.includes(name) && generated.has(`${nodeId ?? ''}\n${key}`)) {
          issues.push({
            code: 'generateParam',
            message: `${owner} free-answer text "${key}" in "${language}" uses contract param "${name}": the browser sets it, it never goes into the prompt`,
            params: { key, language, name },
            ...at,
          });
          continue;
        }
        if (live.includes(name)) continue;
        issues.push({
          code: 'unknownPlaceholder',
          message: `${owner} text "${key}" in "${language}" uses unknown placeholder "${name}"`,
          params: { key, language, name },
          ...at,
        });
      }
    }
  }
  // Texts no step uses and no lookup declares are never shipped: the author removes or declares them.
  if (contract?.lookups !== undefined) {
    for (const key of findUnreferencedChatTexts(document, contract)) {
      issues.push({
        code: 'unreferencedText',
        message: `Text "${key}" is used by no step and declared by no lookup (contract lookups' texts)`,
        params: { key },
      });
    }
  }
  // Cuts of a tree that is already broken would repeat its problems once per audience.
  if (isFullContract(contract) && issues.length === 0) {
    issues.push(...validateChatAudiences({ ...document, contract }));
  }
  return issues;
}
