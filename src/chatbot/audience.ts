// packages/features/ai/src/chatbot/audience.ts

/**
 * @fileoverview Audience cut (publish time)
 * @description Each visitor receives only the part of the tree their role and subscription tier
 * can reach (owner design 2026-11-30: audiences = role x tier, automatic). An audience fixes the
 * session facts `role`, `tier` and `signedIn` (derived from the role: guest = signed out); every
 * condition is reduced with them through the engine's own evaluator: a condition that can never
 * hold removes its button, line, start point, intent or typing policy; one that always holds is
 * dropped; one on other facts (app facts, `visited:*`, `channel`) stays a browser-side condition. Then the nodes no start point can reach
 * are removed and the cut is validated. Pure: no React, no window.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_VISITED_FACT_PREFIX,
  CHATBOT_SESSION_FACTS,
  SUBSCRIPTION_TIERS,
  USER_ROLES,
} from '@donotdev/core';
import type {
  ChatAudience,
  ChatCondition,
  ChatHostContract,
  ChatFacts,
  ChatIntent,
  ChatNode,
  ChatRelease,
  ChatRoot,
  ChatText,
  ChatTree,
  ChatTreeDocument,
} from '@donotdev/core';

import { evaluateCondition } from './conditions';
import { validateChatContract } from './contract';
import {
  chatTextBaseKey,
  getLookupTextKeys,
  getTreeTextUses,
} from './document';
import { validateTreeIssues } from './validateTree';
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
  const lines = single ? [text] : text;
  const kept: ChatText[] = [];
  for (const line of lines) {
    const reduced = reduceWhen(line.when, fixed);
    if (reduced === false) continue;
    const { when: _when, ...rest } = line;
    kept.push({ ...rest, ...keptWhen(reduced) });
  }
  return single && kept.length === 1 && kept[0] ? kept[0] : kept;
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
    case 'ask':
    case 'prompt':
      return node.text ? { ...node, text: cutLines(node.text, fixed) } : node;
    case 'resolve':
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
    case 'ask':
    case 'prompt':
      return [node.next];
    case 'resolve':
      return [...(node.next === undefined ? [] : [node.next]), node.onError];
  }
}

/** One cut pass: conditions reduced, unreachable parts and nodes removed. */
function cutOnce(tree: ChatTree, fixed: ChatFacts): ChatTree {
  const roots: ChatRoot[] = [];
  for (const root of tree.roots) {
    const reduced = reduceWhen(root.when, fixed);
    if (reduced === false) continue;
    roots.push({ node: root.node, ...keptWhen(reduced) });
    // A start point that always matches hides the ones after it.
    if (reduced === true) break;
  }

  const freeTextWhen = tree.freeText
    ? reduceChatCondition(tree.freeText.when, fixed)
    : false;
  // Typed text reaches intents and the fallback only through the free-text policy.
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
    ...roots.map((root) => root.node),
    ...intents.map((intent) => intent.next),
    ...(freeText ? [freeText.fallback] : []),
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
  return {
    version: tree.version,
    roots,
    nodes,
    ...(intents.length > 0 ? { intents } : {}),
    ...(freeText ? { freeText } : {}),
  };
}

/**
 * The part of a tree an audience can reach. Conditions are reduced with `fixed`
 * ({@link reduceChatCondition}): buttons, node lines, start points, intents and the typing
 * policy that can never hold are removed, those that always hold lose their condition (a typing
 * policy keeps `{ all: [] }`), the others keep what still depends on facts not fixed. A start
 * point that always matches drops the ones after it; intents and the fallback go with the typing
 * policy. Nodes no start point (or intent, or fallback) reaches are removed. A node the audience
 * never reaches is never visited: its `visited:` fact is fixed absent (a button shown only after
 * a node the audience cannot reach goes too, also when that node is reached only through it).
 *
 * Reachability follows the tree's links. A lookup that answers with its own `next` must name a
 * node the audience reaches through a link: a node reached only that way is removed (the engine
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
 * texts of lookups the audience never reaches, and texts nothing uses or declares (reported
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
 * the text names they declare never reach an audience that cannot run them, e.g. `pro.*` texts in
 * a guest release); facts, params, actions and cards are kept whole.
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
  for (const node of Object.values(cut.nodes)) {
    if (node.kind === 'resolve') run.add(node.resolver);
  }
  return {
    ...contract,
    lookups: contract.lookups.filter((lookup) => run.has(lookup.name)),
  };
}

/**
 * Every audience of a published bot: each role of `USER_ROLES` x each tier of
 * `SUBSCRIPTION_TIERS`, as the app resolves them (`overrideUserRoles` /
 * `overrideSubscriptionTiers` applied), roles then tiers in declaration order.
 *
 * @returns Audiences
 */
export function chatbotAudiences(): ChatAudience[] {
  const tiers = [...new Set(Object.values(SUBSCRIPTION_TIERS))];
  return [...new Set(Object.values(USER_ROLES))].flatMap((role) =>
    tiers.map((tier) => ({ role, tier }))
  );
}

/** Label of an audience in problems and statistics: `role/tier`. */
export const chatAudienceLabel = (audience: ChatAudience): string =>
  `${audience.role}/${audience.tier}`;

/**
 * The facts an audience fixes at publish: its role, its tier, and `signedIn`, derived from the
 * role (`USER_ROLES.GUEST` = signed out, every other role = signed in). A guest release so holds
 * no signed-in-only part of the tree (start points, buttons, lines, typing, intents, their texts),
 * and a signed-in release no signed-out-only part.
 */
export const chatAudienceFacts = (audience: ChatAudience): ChatFacts => ({
  [CHATBOT_SESSION_FACTS.ROLE]: audience.role,
  [CHATBOT_SESSION_FACTS.TIER]: audience.tier,
  [CHATBOT_SESSION_FACTS.SIGNED_IN]: audience.role !== USER_ROLES.GUEST,
});

/**
 * Problems of the audience cuts of a document with a contract: the contract's own problems
 * ({@link validateChatContract}), then, per audience (role x tier), every problem of its cut tree
 * ({@link validateTreeIssues} against the contract), tagged with `audience` (`role/tier`, in
 * `params` too).
 *
 * @param document - Document with its contract
 * @param audiences - Audiences, default {@link chatbotAudiences}
 * @returns Problems (empty = every audience gets a valid tree)
 */
export function validateChatAudiences(
  document: ChatTreeDocument,
  audiences: readonly ChatAudience[] = chatbotAudiences()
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
  for (const audience of audiences) {
    const label = chatAudienceLabel(audience);
    const cut = cutChatTree(document.tree, chatAudienceFacts(audience));
    for (const issue of validateTreeIssues(cut, contract)) {
      issues.push({
        ...issue,
        audience: label,
        message: `Audience "${label}": ${issue.message}`,
        params: { ...issue.params, audience: label },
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
 * @param audience - Role and tier
 * @param language - A language of the document
 * @param cut - The tree cut for the audience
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
    role: audience.role,
    tier: audience.tier,
    language,
    namespace: document.namespace,
    tree: cut,
    messages: cutChatMessages(messages, cut, contract),
    contract: cutChatContract(contract, cut),
    ...(document.config ? { config: document.config } : {}),
  };
}

/**
 * Every release of a document: one per audience (role x tier) and language of its texts, each
 * tree cut for its audience ({@link cutChatTree} with `role` and `tier` fixed) and validated.
 * Each release carries the texts ({@link cutChatMessages}) and the contract lookups
 * ({@link cutChatContract}) its cut reaches, nothing more.
 * The editor calls it at publish with the version being published and writes one
 * `chatbot_releases` row per release.
 *
 * @param document - Document with its contract (validated by `validateChatTreeDocument`)
 * @param audiences - Audiences, default {@link chatbotAudiences}
 * @returns Releases, audiences then languages in document order
 * @throws {ChatReleaseError} No contract, an invalid contract, or an invalid cut
 */
export function buildChatReleases(
  document: ChatTreeDocument,
  audiences: readonly ChatAudience[] = chatbotAudiences()
): ChatRelease[] {
  const issues = validateChatAudiences(document, audiences);
  if (issues.length > 0) throw new ChatReleaseError(issues);
  const releases: ChatRelease[] = [];
  for (const audience of audiences) {
    const cut = cutChatTree(document.tree, chatAudienceFacts(audience));
    for (const language of Object.keys(document.messages)) {
      releases.push(buildRelease(document, audience, language, cut));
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
    release.role,
    release.tier,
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
