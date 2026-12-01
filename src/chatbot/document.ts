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

import { CHAT_BUTTON_TITLE_MAX, CHAT_TREE_VERSION } from '@donotdev/core';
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
 * start point, no node, no text, version `0` (never published), namespace = bot id. The editor
 * shows it empty; the first publish stores version 1. The database is the single source of a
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
    tree: { version: CHAT_TREE_VERSION, roots: [], nodes: {} },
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
  /** Owning node; absent for intents. */
  nodeId?: string;
  /** Owning choice (menu buttons: label and intent). */
  choiceId?: string;
  /** Part of the node it fills: `text`, `label`, `intent`, `pending`, `submit`, `placeholder`, `field:<id>`, `option:<field>:<value>`. */
  role: string;
  /** Node lines (`role: 'text'`): position in the node's `text` (0 for a single text). */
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
  const addLines = (text: ChatText | readonly ChatText[] | undefined) =>
    textList(text).forEach((line, index) =>
      uses.push({ text: line, nodeId, role: 'text', line: index })
    );
  switch (node.kind) {
    case 'message':
      addLines(node.text);
      break;
    case 'menu':
      addLines(node.text);
      for (const choice of node.choices) {
        add(choice.label, 'label', choice.id);
        add(choice.intent, 'intent', choice.id);
      }
      break;
    case 'action':
      addLines(node.text);
      break;
    case 'ask':
      addLines(node.text);
      for (const field of node.fields) {
        add(field.label, `field:${field.id}`);
        if (field.kind === 'text')
          add(field.placeholder, `placeholder:${field.id}`);
        if (field.kind === 'single' || field.kind === 'multi') {
          for (const option of field.options) {
            add(option.label, `option:${field.id}:${option.value}`);
          }
        }
      }
      add(node.submit, 'submit');
      break;
    case 'prompt':
      addLines(node.text);
      add(node.placeholder, 'placeholder');
      break;
    case 'resolve':
      add(node.pending, 'pending');
      break;
  }
  return uses;
}

/**
 * Every text the tree uses (nodes in order, then intents).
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
    uses.push({ text: intent.intent, role: 'intent' });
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
 * document, plus each button title (menu choice label) longer than `CHAT_BUTTON_TITLE_MAX` (40)
 * characters in a language (`buttonTitle`), plus (when `contract.params` is given) each `{{placeholder}}` of a tree text that is
 * neither a live value nor one of that text's own `params` (`unknownPlaceholder`), plus (when
 * `contract.lookups` is given) each message key no step uses and no lookup declares
 * (`unreferencedText`, {@link findUnreferencedChatTexts}), plus (when `contract.nodes` is
 * given) each node id the app's code jumps to that the tree lacks (`missingNode`). With a full
 * contract, also the contract's own problems and every problem of each audience's cut tree
 * (`validateChatAudiences`, tagged with `audience`). Quoted keys (`ns:key`) are not checked:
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
  // Button titles (menu choice labels): WhatsApp's 20-character limit, in every language.
  const titles = new Map<string, { nodeId: string; choiceId: string }>();
  for (const use of getTreeTextUses(document.tree)) {
    if (use.role !== 'label' || !use.nodeId || !use.choiceId) continue;
    if (isQuotedChatKey(use.text.key)) continue;
    titles.set(`${use.nodeId}\n${use.text.key}`, {
      nodeId: use.nodeId,
      choiceId: use.choiceId,
    });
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
  const live = contract?.params?.map((param) => param.name);
  for (const { nodeId, key, params } of uses.values()) {
    const owner = nodeId ? `Node "${nodeId}"` : 'Intent';
    const at = nodeId ? { nodeId } : {};
    for (const language of languages) {
      const text = document.messages[language]?.[key];
      if (text === undefined || text.trim() === '') {
        issues.push({
          code: 'missingText',
          message: `${owner} text "${key}" is missing in "${language}"`,
          params: { key, language },
          ...at,
        });
        continue;
      }
      if (!live) continue;
      for (const name of getTextPlaceholders(text)) {
        if (live.includes(name) || params.has(name)) continue;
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
