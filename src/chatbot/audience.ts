// packages/features/ai/src/chatbot/audience.ts

/**
 * @fileoverview Audiences and the cut per level (publish time)
 * @description Each visitor receives only the part of the tree their audience can reach
 * (owner model 2026-12-06: levels `public < customer < pro < staff`, each sees its own content
 * and everything below; the app maps the levels above `public` to page-access rules in
 * `ChatHostContract.audiences`, a level it does not map is not used). A visitor's level is the
 * highest used level whose rule they pass (the check of `can.navigate`). A level fixes the
 * session fact `audience`; every condition is reduced with it through the engine's own
 * evaluator: a condition that can never hold removes its button, line, intent or
 * typing policy; one that always holds is dropped; one on other facts (app facts, `visited:*`,
 * `channel`) stays a browser-side condition. The cut keeps the level's welcome step (`chatWelcomeNode`);
 * then the nodes neither it nor an intent can reach are removed and the cut is validated. Pure: no React, no window.
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_AUDIENCES,
  CHAT_VISITED_FACT_PREFIX,
  CHATBOT_SESSION_FACTS,
  chatWelcomeNode,
} from '@donotdev/core';
import type {
  ChatAudience,
  ChatAudienceMap,
  ChatAudienceRule,
  ChatCondition,
  ChatHostContract,
  ChatFacts,
  ChatIntent,
  ChatNode,
  ChatRelease,
  ChatText,
  ChatTree,
  ChatTreeDocument,
  ChatWelcome,
} from '@donotdev/core';

import { evaluateCondition } from './conditions';
import { validateChatContract } from './contract';
import {
  chatTextBaseKey,
  getLookupTextKeys,
  getTreeTextUses,
} from './document';
import { chatTreeTakesText, validateTreeIssues } from './validateTree';
import type { ChatTreeIssue } from './validateTree';

/**
 * A condition reduced with fixed facts: `true` (always holds), `false` (never holds), or the
 * part that still depends on facts not fixed.
 */
export type ChatReducedCondition = boolean | ChatCondition;

/**
 * Reduces a condition with the facts an audience fixes. A leaf on a fixed fact is evaluated by
 * the engine's evaluator ({@link evaluateCondition}: same semantics as at runtime, a fixed `null`
 * included); a leaf on another fact stays. `all` / `any` / `not` combine the results
 * (`all: []` is true, `any: []` is false, as in the engine).
 *
 * @param condition - Condition of the tree
 * @param fixed - Facts fixed for every visitor of the audience
 * @returns `true`, `false`, or the remaining condition
 */
export function reduceChatCondition(
  condition: ChatCondition,
  fixed: ChatFacts
): ChatReducedCondition {
  if ('all' in condition) {
    const rest: ChatCondition[] = [];
    for (const part of condition.all) {
      const reduced = reduceChatCondition(part, fixed);
      if (reduced === false) return false;
      if (reduced !== true) rest.push(reduced);
    }
    if (rest.length === 0) return true;
    return rest.length === 1 && rest[0] ? rest[0] : { all: rest };
  }
  if ('any' in condition) {
    const rest: ChatCondition[] = [];
    for (const part of condition.any) {
      const reduced = reduceChatCondition(part, fixed);
      if (reduced === true) return true;
      if (reduced !== false) rest.push(reduced);
    }
    if (rest.length === 0) return false;
    return rest.length === 1 && rest[0] ? rest[0] : { any: rest };
  }
  if ('not' in condition) {
    const reduced = reduceChatCondition(condition.not, fixed);
    return typeof reduced === 'boolean' ? !reduced : { not: reduced };
  }
  if (!Object.hasOwn(fixed, condition.fact)) return condition;
  return evaluateCondition(condition, fixed);
}

/** Reduces an optional `when`: absent stays absent (always). */
const reduceWhen = (
  when: ChatCondition | undefined,
  fixed: ChatFacts
): ChatReducedCondition => (when ? reduceChatCondition(when, fixed) : true);

/** `when` to keep on a kept part: none when it always holds. */
const keptWhen = (reduced: ChatReducedCondition) =>
  reduced === true || reduced === false ? {} : { when: reduced };

/** Node lines with their reduced conditions; lines that never show are removed. */
function cutLines(
  text: ChatText | readonly ChatText[],
  fixed: ChatFacts
): ChatText | readonly ChatText[] {
  const single = 'key' in text;
  const kept = cutLineList(single ? [text] : text, fixed);
  return single && kept.length === 1 && kept[0] ? kept[0] : kept;
}

/** A list of lines with their conditions reduced; the lines that can never show removed. */
function cutLineList(lines: readonly ChatText[], fixed: ChatFacts): ChatText[] {
  return lines.flatMap((line) => {
    const reduced = reduceWhen(line.when, fixed);
    if (reduced === false) return [];
    const { when: _when, ...rest } = line;
    return [{ ...rest, ...keptWhen(reduced) }];
  });
}

/** A node with its lines and buttons reduced. */
function cutNode(node: ChatNode, fixed: ChatFacts): ChatNode {
  switch (node.kind) {
    case 'message':
      return { ...node, text: cutLines(node.text, fixed) };
    case 'menu': {
      const choices = node.choices.flatMap((choice) => {
        const reduced = reduceWhen(choice.when, fixed);
        if (reduced === false) return [];
        const { when: _when, ...rest } = choice;
        return [{ ...rest, ...keptWhen(reduced) }];
      });
      return {
        ...node,
        ...(node.text ? { text: cutLines(node.text, fixed) } : {}),
        choices,
      };
    }
    case 'action': {
      // One optional line: removed when it never shows.
      if (!node.text) return node;
      const { text, ...rest } = node;
      const reduced = reduceWhen(text.when, fixed);
      if (reduced === false) return rest;
      const { when: _when, ...line } = text;
      return { ...rest, text: { ...line, ...keptWhen(reduced) } };
    }
    case 'prompt':
    case 'propose':
      return node.text ? { ...node, text: cutLines(node.text, fixed) } : node;
    case 'resolve':
    case 'generate':
      return node;
  }
}

/** Node ids a node can continue to. */
function nodeTargets(node: ChatNode): string[] {
  switch (node.kind) {
    case 'message':
    case 'action':
      return node.next === undefined ? [] : [node.next];
    case 'menu':
      return node.choices.map((choice) => choice.next);
    case 'prompt':
      return [node.next];
    case 'resolve':
    case 'generate':
      return [node.next, node.onError].filter((id) => id !== undefined);
    case 'propose':
      return [node.noneNext, node.onError].filter((id) => id !== undefined);
  }
}

/**
 * The welcome a cut keeps: with the level fixed (`audience`), that level's own step only
 * (`chatWelcomeNode`: its entry, else the nearest lower one's), keyed by the level; else all.
 */
function cutWelcome(welcome: ChatWelcome, fixed: ChatFacts): ChatWelcome {
  const level = fixed[CHATBOT_SESSION_FACTS.AUDIENCE];
  if (level === undefined) return welcome;
  const node = chatWelcomeNode(welcome, level as ChatAudience);
  return node === undefined ? {} : { [level as ChatAudience]: node };
}

/** One cut pass: conditions reduced, unreachable parts and nodes removed. */
function cutOnce(tree: ChatTree, fixed: ChatFacts): ChatTree {
  const welcome = cutWelcome(tree.welcome, fixed);

  const freeTextWhen = tree.freeText
    ? reduceChatCondition(tree.freeText.when, fixed)
    : false;
  // Typed text reaches intents only through the free-text policy.
  const freeText =
    tree.freeText && freeTextWhen !== false
      ? {
          ...tree.freeText,
          when: freeTextWhen === true ? { all: [] } : freeTextWhen,
        }
      : undefined;
  const intents: ChatIntent[] = freeText
    ? (tree.intents ?? []).flatMap((intent) => {
        const reduced = reduceWhen(intent.when, fixed);
        if (reduced === false) return [];
        const { when: _when, ...rest } = intent;
        return [{ ...rest, ...keptWhen(reduced) }];
      })
    : [];

  const cutNodes = new Map<string, ChatNode>();
  const pending = [
    ...Object.values(welcome),
    ...intents.map((intent) => intent.next),
    ...(tree.fallback !== undefined ? [tree.fallback] : []),
  ];
  while (pending.length > 0) {
    const id = pending.shift();
    if (id === undefined || cutNodes.has(id)) continue;
    // A missing target is left to validation (`missingTarget`), as in the full tree.
    if (!Object.hasOwn(tree.nodes, id)) continue;
    const node = tree.nodes[id];
    if (!node) continue;
    const cut = cutNode(node, fixed);
    cutNodes.set(id, cut);
    pending.push(...nodeTargets(cut));
  }

  // Original order kept: the same tree always cuts to the same JSON (stable fingerprint).
  const nodes: Record<string, ChatNode> = {};
  for (const id of Object.keys(tree.nodes)) {
    const node = cutNodes.get(id);
    if (node) nodes[id] = node;
  }
  const cut: ChatTree = {
    version: tree.version,
    welcome,
    nodes,
    ...(intents.length > 0 ? { intents } : {}),
    ...(freeText ? { freeText } : {}),
    ...(tree.fallback !== undefined ? { fallback: tree.fallback } : {}),
  };
  if (!chatTreeTakesText(cut)) return cut;
  // The scope, the replies' own lines and the knowledge go with typing; a reply left without a
  // line says the framework's.
  const scope = cutLineList(tree.scope ?? [], fixed);
  const replies = Object.fromEntries(
    Object.entries(tree.replies ?? {}).flatMap(([id, lines]) => {
      const kept = cutLineList(lines ?? [], fixed);
      return kept.length > 0 ? [[id, kept]] : [];
    })
  );
  return {
    ...cut,
    ...(scope.length > 0 ? { scope } : {}),
    ...(Object.keys(replies).length > 0 ? { replies } : {}),
    ...(tree.knowledge === true ? { knowledge: true } : {}),
  };
}

/**
 * The part of a tree an audience can reach. Conditions are reduced with `fixed`
 * ({@link reduceChatCondition}): buttons, node lines, intents, scope and reply
 * lines and the typing policy that can never hold are removed, those that always hold lose their
 * condition (a typing policy keeps `{ all: [] }`), the others keep what still depends on facts
 * not fixed. With the level fixed (`audience`), the welcome keeps that level's step only, keyed
 * by the level (its entry, else the nearest lower one's: `chatWelcomeNode`); intents go with the
 * typing policy; the scope, the replies' own lines and `knowledge` go with typing (a cut that
 * takes typed text, {@link chatTreeTakesText}). Nodes neither
 * the welcome nor an intent reaches are removed. A node the level
 * never reaches is never visited: its `visited:` fact is fixed absent (a button shown only after
 * a node the level cannot reach goes too, also when that node is reached only through it).
 *
 * Reachability follows the tree's links. A lookup that answers with its own `next` must name a
 * node the level reaches through a link: a node reached only that way is removed (the engine
 * then reports the missing node once and takes its recovery exit, see
 * `ChatEngineConfig.contactAction`).
 *
 * @param tree - The full tree (validated)
 * @param fixed - Facts the audience fixes
 * @returns The cut tree
 */
export function cutChatTree(tree: ChatTree, fixed: ChatFacts): ChatTree {
  // Least fixed point: a node can only have been visited if it is reachable. Start from "nothing
  // visited", then let the reached nodes be visited, until the reached set stops growing (it only
  // grows: an unfixed `visited:` fact keeps a condition that a fixed absent one may remove).
  let reached = new Set<string>();
  for (;;) {
    const facts: Record<string, ChatFacts[string]> = { ...fixed };
    for (const id of Object.keys(tree.nodes)) {
      if (!reached.has(id)) facts[`${CHAT_VISITED_FACT_PREFIX}${id}`] = null;
    }
    const cut = cutOnce(tree, facts);
    const next = new Set(Object.keys(cut.nodes));
    if (next.size === reached.size) return cut;
    reached = next;
  }
}

/**
 * Texts of one language a cut tree needs: the keys the cut uses, plus the texts declared by the
 * lookups the cut runs (`ChatContractLookup.texts` of each `resolve` node kept), plural forms
 * (`key_one`, `key_other`…) with their key. Anything else is left out: texts of removed parts,
 * texts of lookups the level never reaches, and texts nothing uses or declares (reported
 * before publish as `unreferencedText`).
 *
 * @param messages - One language of the document
 * @param cut - Cut tree
 * @param contract - Host contract (lookup texts); absent: tree texts only
 * @returns Texts to deliver
 */
export function cutChatMessages(
  messages: Readonly<Record<string, string>>,
  cut: ChatTree,
  contract?: ChatHostContract
): Record<string, string> {
  const kept = new Set(getTreeTextUses(cut).map((use) => use.text.key));
  const lookups = new Set<string>();
  for (const node of Object.values(cut.nodes)) {
    if (node.kind === 'resolve') lookups.add(node.resolver);
  }
  for (const key of getLookupTextKeys(contract, lookups)) kept.add(key);
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(messages)) {
    if (kept.has(key) || kept.has(chatTextBaseKey(key))) out[key] = text;
  }
  return out;
}

/**
 * The contract a cut tree ships with: the lookups the cut never runs are dropped (their names and
 * the text names they declare never reach a level that cannot run them, e.g. `pro.*` texts in
 * a public release), and so are the sources no propose step of the cut searches; facts, params,
 * actions and cards are kept whole.
 *
 * @param contract - Host contract of the document
 * @param cut - Cut tree
 * @returns Contract of the release
 */
export function cutChatContract(
  contract: ChatHostContract,
  cut: ChatTree
): ChatHostContract {
  const run = new Set<string>();
  const searched = new Set<string>();
  for (const node of Object.values(cut.nodes)) {
    if (node.kind === 'resolve') run.add(node.resolver);
    if (node.kind === 'propose') searched.add(node.source);
  }
  return {
    ...contract,
    lookups: contract.lookups.filter((lookup) => run.has(lookup.name)),
    ...(contract.sources
      ? { sources: contract.sources.filter((source) => searched.has(source.name)) }
      : {}),
  };
}

/**
 * The audiences a visitor reaches, lowest first: `public`, then each level the bot maps
 * (`ChatHostContract.audiences`) whose rule they pass. The visitor's level is the last one. A
 * level the bot does not map is never reached (an admin of a bot without `staff` gets the next
 * level they pass).
 *
 * @param audiences - The bot's levels (`contract.audiences`); absent: `public` only
 * @param passes - Whether the visitor passes a rule: the visitor's `can.navigate`
 * (`@donotdev/auth`), so a level's rule means what it means on a page
 * @returns Levels, lowest first (`public` always first)
 *
 * @example
 * ```ts
 * const audiences = { customer: { required: true }, pro: { tier: 'pro' } };
 * chatVisitorAudiences(audiences, can.navigate); // signed-in pro: ['public', 'customer', 'pro']
 * ```
 */
export function chatVisitorAudiences(
  audiences: ChatAudienceMap | undefined,
  passes: (rule: ChatAudienceRule) => boolean
): ChatAudience[] {
  return CHAT_AUDIENCES.filter((level) => {
    if (level === 'public') return true;
    const rule = audiences?.[level];
    return rule !== undefined && passes(rule);
  });
}

/**
 * The audiences a bot uses, lowest first: `public`, then each level it maps. One release
 * per used level and language is published.
 *
 * @param audiences - The bot's levels (`contract.audiences`); absent: `public` only
 * @returns Levels, lowest first
 */
export const chatAudiences = (
  audiences: ChatAudienceMap | undefined
): ChatAudience[] => chatVisitorAudiences(audiences, () => true);

/**
 * The rule of a used level, as its release rows carry it: `public` reaches everyone
 * (`{ required: false }`); another level its mapped rule, `required` written out (a release
 * row's `required` is never empty: row-level security reads an empty one as "no rule", fail
 * closed).
 *
 * @param audiences - The bot's levels (`contract.audiences`)
 * @param level - A level the bot uses
 * @returns The rule
 * @throws {Error} A level the bot does not map
 */
export function chatAudienceRule(
  audiences: ChatAudienceMap | undefined,
  level: ChatAudience
): ChatAudienceRule & { required: boolean } {
  if (level === 'public') return { required: false };
  const rule = audiences?.[level];
  if (!rule) throw new Error(`Chat audience "${level}" is not mapped by the bot`);
  return { ...rule, required: rule.required === true };
}

/** The facts an audience fixes at publish: `audience`. */
export const chatAudienceFacts = (level: ChatAudience): ChatFacts => ({
  [CHATBOT_SESSION_FACTS.AUDIENCE]: level,
});

/**
 * The dead ends of a level's cut tree: the steps it reaches after which the visitor has
 * nothing to answer and cannot type, so the conversation stops there. A step is one when it
 * ends its chain without waiting (a `message` or an `action` without `next`, a `menu` none of
 * whose buttons the level can ever see) and the cut has no typing policy (none in the tree,
 * or its `when` can never hold for the level). Only the level's fixed fact (`audience`) decides:
 * a button or a typing policy whose `when` still depends on a fact known at runtime only (app
 * facts, `visited:*`, `channel`) counts as available (no false positive), and so does a
 * `resolve` step without `next` (its lookup may answer with one). `prompt` and `propose` steps
 * wait for the visitor.
 *
 * @param cut - Tree cut for one level ({@link cutChatTree})
 * @returns Node ids, in tree order
 */
function findChatDeadEnds(cut: ChatTree): string[] {
  if (cut.freeText) return [];
  return Object.entries(cut.nodes).flatMap(([id, node]) => {
    switch (node.kind) {
      case 'message':
      case 'action':
        return node.next === undefined ? [id] : [];
      case 'menu':
        return node.choices.length === 0 ? [id] : [];
      default:
        return [];
    }
  });
}

/**
 * Problems of the level cuts of a document with a contract: the contract's own problems
 * ({@link validateChatContract}, its `audiences` map included), then, per used level
 * ({@link chatAudiences}), every problem of its cut tree ({@link validateTreeIssues} against
 * the contract) and every dead end (`deadEnd`: a step after which the visitor has nothing to
 * answer and cannot type, {@link findChatDeadEnds}; it blocks publishing like every problem),
 * tagged with `audience` (the level, in `params` too).
 *
 * @param document - Document with its contract
 * @returns Problems (empty = every used level gets a valid tree)
 */
export function validateChatAudiences(
  document: ChatTreeDocument
): ChatTreeIssue[] {
  const contract = document.contract;
  if (!contract) {
    return [
      {
        code: 'noContract',
        message: 'Document has no host contract',
        params: {},
      },
    ];
  }
  const issues = validateChatContract(contract);
  if (issues.length > 0) return issues;
  for (const level of chatAudiences(contract.audiences)) {
    const cut = cutChatTree(document.tree, chatAudienceFacts(level));
    for (const issue of validateTreeIssues(cut, contract)) {
      issues.push({
        ...issue,
        audience: level,
        message: `Audience "${level}": ${issue.message}`,
        params: { ...issue.params, audience: level },
      });
    }
    for (const node of findChatDeadEnds(cut)) {
      issues.push({
        code: 'deadEnd',
        audience: level,
        message: `Audience "${level}": step "${node}" is a dead end (nothing to answer, typing closed)`,
        params: { node, audience: level },
        nodeId: node,
      });
    }
  }
  return issues;
}

/** Thrown by {@link buildChatReleases} when a cut is not valid; `issues` say why. */
export class ChatReleaseError extends Error {
  readonly issues: readonly ChatTreeIssue[];
  constructor(issues: readonly ChatTreeIssue[]) {
    super(
      `Chat releases not built:\n${issues.map((issue) => issue.message).join('\n')}`
    );
    this.name = 'ChatReleaseError';
    this.issues = issues;
  }
}

/**
 * The release of one audience in one language.
 *
 * @param document - Document (its version is the release's)
 * @param audience - Audience
 * @param language - A language of the document
 * @param cut - The tree cut for the level
 */
function buildRelease(
  document: ChatTreeDocument,
  audience: ChatAudience,
  language: string,
  cut: ChatTree
): ChatRelease {
  const contract = document.contract;
  const messages = document.messages[language];
  if (!contract || !messages)
    throw new Error(`Chat release: no contract or no "${language}" texts`);
  return {
    tenantId: document.tenantId,
    version: document.version,
    audience,
    language,
    namespace: document.namespace,
    tree: cut,
    messages: cutChatMessages(messages, cut, contract),
    contract: cutChatContract(contract, cut),
    ...(document.config ? { config: document.config } : {}),
  };
}

/**
 * Every release of a document: one per used audience ({@link chatAudiences}: `public`
 * and each level the contract maps) and language of its texts, each tree cut for its level
 * ({@link cutChatTree} with `audience` fixed) and validated. Each release carries the texts
 * ({@link cutChatMessages}) and the contract lookups ({@link cutChatContract}) its cut reaches,
 * nothing more. The editor calls it at publish with the version being published and writes one
 * `chatbot_releases` row per release, the level's rule copied in ({@link chatAudienceRule}).
 *
 * @param document - Document with its contract (validated by `validateChatTreeDocument`)
 * @returns Releases, levels (lowest first) then languages in document order
 * @throws {ChatReleaseError} No contract, an invalid contract, or an invalid cut
 */
export function buildChatReleases(document: ChatTreeDocument): ChatRelease[] {
  const issues = validateChatAudiences(document);
  if (issues.length > 0) throw new ChatReleaseError(issues);
  const releases: ChatRelease[] = [];
  for (const level of chatAudiences(document.contract?.audiences)) {
    const cut = cutChatTree(document.tree, chatAudienceFacts(level));
    for (const language of Object.keys(document.messages)) {
      releases.push(buildRelease(document, level, language, cut));
    }
  }
  return releases;
}

/** Documents built from releases, one per bot, version, audience and language. */
const releaseDocuments = new Map<string, ChatTreeDocument>();

/**
 * The document a release describes (its one language), for `useChatTreeTenant` /
 * `chatTenantFromDocument`. A release of the same bot, version, audience and language always
 * gives the same document (a refetch returns new row objects), so its texts are registered once
 * and the widget restarts only on a new version or audience.
 *
 * @param release - A release
 * @returns Document with one language
 */
export function chatTreeDocumentFromRelease(
  release: ChatRelease
): ChatTreeDocument {
  const cacheKey = [
    release.tenantId,
    release.version,
    release.audience,
    release.language,
  ].join('\n');
  const cached = releaseDocuments.get(cacheKey);
  if (cached) return cached;
  const document: ChatTreeDocument = {
    tenantId: release.tenantId,
    namespace: release.namespace,
    version: release.version,
    tree: release.tree,
    messages: { [release.language]: release.messages },
    contract: release.contract,
    ...(release.config ? { config: release.config } : {}),
  };
  releaseDocuments.set(cacheKey, document);
  return document;
}
