// packages/features/ai/src/chatbot/validateTree.ts

/**
 * @fileoverview Chatbot tree validation
 * @description Structural checks for a chatbot tree (often loaded from JSON): dangling
 * node references, duplicate ids, unknown resolvers/actions, invalid levels and limits.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  AI_TIERS,
  CHAT_AUDIENCES,
  CHAT_CONTACT_NODE,
  CHAT_CARDS_MAX,
  CHAT_LIST_ROWS_MAX,
  CHAT_PROPOSE,
  CHAT_REPLIES,
  CHAT_RESERVED_INTENTS,
  CHAT_TEXT_WORDINGS_MAX,
  CHAT_TREE_VERSION,
  CHAT_VISITED_FACT_PREFIX,
  CHATBOT_SESSION_FACTS,
} from '@donotdev/core';
import type {
  ChatAudience,
  ChatCondition,
  ChatHostContract,
  ChatLevel,
  ChatNode,
  ChatText,
  ChatTree,
} from '@donotdev/core';

/** Widened check: JSON may carry `L0` where the type forbids it. */
const isScripted = (level: ChatLevel): boolean => level === 'L0';

const isFactValue = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value);

/**
 * Whether a condition is well formed (JSON may carry anything): known operator, a fact name,
 * a value of the operator's type (a level of `CHAT_AUDIENCES` for the session fact `audience`);
 * `all` / `any` / `not` checked recursively.
 *
 * @param condition - Condition to check
 * @returns True when the engine can evaluate it as meant
 */
export function isValidCondition(condition: ChatCondition): boolean {
  // why: the input comes from JSON; read it untyped to check its shape.
  const c = condition as unknown as Record<string, unknown>;
  if (typeof c !== 'object' || c === null) return false;
  if ('all' in c)
    return (
      Array.isArray(c.all) &&
      c.all.every((x) => isValidCondition(x as ChatCondition))
    );
  if ('any' in c)
    return (
      Array.isArray(c.any) &&
      c.any.every((x) => isValidCondition(x as ChatCondition))
    );
  if ('not' in c) return isValidCondition(c.not as ChatCondition);
  if (typeof c.fact !== 'string' || c.fact === '') return false;
  // The session's audience compares with levels only: a misspelt one would hide the part
  // from every visitor.
  if (
    c.fact === CHATBOT_SESSION_FACTS.AUDIENCE &&
    (c.op === 'eq' || c.op === 'neq' || c.op === 'in')
  ) {
    const values: unknown[] = c.op === 'in' && Array.isArray(c.value) ? c.value : [c.value];
    if (!values.every((value) => (CHAT_AUDIENCES as readonly unknown[]).includes(value))) {
      return false;
    }
  }
  switch (c.op) {
    case 'truthy':
    case 'falsy':
      return true;
    case 'eq':
    case 'neq':
      return isFactValue(c.value);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return typeof c.value === 'number' && Number.isFinite(c.value);
    case 'in':
      return Array.isArray(c.value) && c.value.every(isFactValue);
    default:
      return false;
  }
}

/** The lines of a node (`text`, one or many), the texts a `when` applies to. */
function nodeLines(node: ChatNode): readonly ChatText[] {
  if (node.kind === 'resolve' || node.kind === 'generate' || node.text === undefined) return [];
  return 'key' in node.text ? [node.text] : node.text;
}

/** The lines a step says (its lines, a lookup's pending line): the texts that may take `alt`. */
function saidLines(node: ChatNode): readonly ChatText[] {
  if (node.kind === 'resolve') return node.pending ? [node.pending] : [];
  if (node.kind === 'propose') {
    return [
      ...nodeLines(node),
      ...[node.pending, node.groupText].filter((text) => text !== undefined),
      node.results,
      node.followUp,
      node.none,
    ];
  }
  return nodeLines(node);
}

/** The node's other texts (labels, intents, placeholders): no `alt` there. */
function otherTexts(node: ChatNode): readonly ChatText[] {
  switch (node.kind) {
    case 'menu':
      return node.choices.flatMap((c) => (c.label ? [c.label] : []));
    case 'prompt':
      // A stored tree can lack the intent (`promptIntent` reports it).
      return [node.intent, node.placeholder].filter((text) => text !== undefined);
    case 'propose':
      return node.placeholder ? [node.intent, node.placeholder] : [node.intent];
    case 'generate':
      return node.instructions;
    default:
      return [];
  }
}

/**
 * Whether a tree takes typed text: a typing policy (`freeText`), a `prompt` or `propose` step
 * (open to typing while they wait), or a `generate` step (it answers typed text). Such a tree is routed (the engine needs its router), gets the
 * framework-reserved intents, and needs a `scope` and a hand-over action (`noScope`, `noHandoff`).
 *
 * @param tree - Tree (full, or an audience's cut)
 * @returns True when a visitor can type in it
 */
export function chatTreeTakesText(tree: ChatTree): boolean {
  return (
    tree.freeText !== undefined ||
    Object.values(tree.nodes).some(
      (node) => node.kind === 'prompt' || node.kind === 'propose' || node.kind === 'generate'
    )
  );
}

/**
 * The names a tree is checked against: any part of the host contract (`ChatHostContract`,
 * `@donotdev/core`). Each part given is checked (`actions`, `lookups`, `facts`); a part left out
 * is not, except `sources`: whenever a contract is given, a propose step's source must be one of
 * its `sources` (absent = none declared).
 */
export type ChatTreeContractCheck = Partial<ChatHostContract>;

/** Facts the bot sets itself: the engine's `channel` and the session facts. */
const BOT_FACTS: ReadonlySet<string> = new Set([
  'channel',
  ...Object.values(CHATBOT_SESSION_FACTS),
]);

/** Facts a condition reads (leaves), recursively. */
function conditionFacts(condition: ChatCondition, out: Set<string>): void {
  if ('all' in condition) condition.all.forEach((c) => conditionFacts(c, out));
  else if ('any' in condition)
    condition.any.forEach((c) => conditionFacts(c, out));
  else if ('not' in condition) conditionFacts(condition.not, out);
  else out.add(condition.fact);
}

/**
 * What a {@link ChatTreeIssue} is about: an editor translates it (`params` fill the text).
 * `missingText`, `noLanguage`, `unknownPlaceholder`, `unreferencedText` and `buttonTitle` come
 * from `validateChatTreeDocument` (they need the texts), `missingNode` too (a node id the app's
 * code jumps to, `ChatHostContract.nodes`, that the full tree lacks; params `node`);
 * `contractDuplicate`, `contractReserved`, `contractAudience` (an audience of the contract
 * that is not `customer` / `pro` / `staff` or whose rule is refused; params `level`, `problem`)
 * and `noContract` from the host contract checks (`validateChatContract`,
 * `validateChatAudiences`); `deadEnd` from `validateChatAudiences` (a step of a level's
 * cut after which the visitor has nothing to answer and cannot type; params `node`, `audience`).
 * A tree that takes typed text ({@link chatTreeTakesText}) needs `scope` lines (`noScope`) and,
 * against a contract with its actions, a hand-over action (`noHandoff`); a tree intent may not
 * take a framework-reserved id (`reservedIntent`, params `id`); `tree.replies` names only engine
 * replies, each with at least one line, `contactButton` exactly one (`reply`, params `id`).
 * The hand-over is the engine's (`CHAT_CONTACT_NODE`, a valid target): against a contract with
 * its actions, a step running a hand-over action is refused (`handoffNode`, params `name`); a
 * reply leading to it has no label of its own (`contactChoiceLabel`), every other reply has one
 * (`choiceLabel`; both params `id`). A `generate` step needs instruction lines
 * (`generateInstructions`) and a tier of `AI_TIERS` (`generateTier`, params `tier`); it answers
 * typed text, so only a tree intent may lead to it: a welcome, a reply, a `next`, an `onError` or a
 * `noneNext` leading to it is refused (`generateFromButton`, params `from`, `id`, `target`, like
 * `missingTarget`). Each of its `sources` must be a text of the document, and no instruction line
 * or source an app text (`ns:key`): the generate function reads only the bot's texts
 * (`generateSource`, params `key`); their placeholders are `{{app}}` and their own params, never
 * a contract param, which the browser would set into the prompt (`generateParam`, params `key`,
 * `language`, `name`; both from `validateChatTreeDocument`). The tree's `fallback` must be a valid target
 * (`missingTarget`, from `fallback`) and no action step (`fallbackAction`, params `target`).
 * A tree has a welcome step (`noWelcome`), each a valid target (`missingTarget`, from `welcome`,
 * `id` the level). A level's cut keeps that level's step only, so a level the bot uses without a
 * welcome at or below it is `noWelcome` tagged with the level (`validateChatAudiences`).
 * `knowledge` (the reserved `faq` intent) needs a tree that takes typed text (`knowledgeTyping`);
 * it then needs the hand-over like any typed text (`noHandoff`: no match says `outOfScope`).
 */
export type ChatTreeIssueCode =
  | 'version'
  | 'noWelcome'
  | 'missingTarget'
  | 'duplicateChoice'
  | 'menuRows'
  | 'buttonTitle'
  | 'unregisteredAction'
  | 'unregisteredResolver'
  | 'promptAnswer'
  | 'promptIntent'
  | 'resolveLevel'
  | 'freeTextMaxMessages'
  | 'missingText'
  | 'noLanguage'
  | 'invalidCondition'
  | 'unknownPlaceholder'
  | 'undeclaredFact'
  | 'contractDuplicate'
  | 'contractReserved'
  | 'unreferencedText'
  | 'missingNode'
  | 'deadEnd'
  | 'noScope'
  | 'noHandoff'
  | 'handoffNode'
  | 'choiceLabel'
  | 'contactChoiceLabel'
  | 'reservedIntent'
  | 'reply'
  | 'noContract'
  | 'altNotAllowed'
  | 'tooManyWordings'
  | 'unregisteredSource'
  | 'proposeCut'
  | 'proposeMax'
  | 'proposeLevel'
  | 'contractSourceCard'
  | 'contractAudience'
  | 'generateInstructions'
  | 'generateTier'
  | 'generateSource'
  | 'generateParam'
  | 'generateFromButton'
  | 'fallbackAction'
  | 'knowledgeTyping';

/**
 * One validation problem. `nodeId` names the node it belongs to (an editor shows it on that
 * node); absent for tree-level problems (version, welcome, intents, free text). `code` and
 * `params` let a UI translate it; `message` is the English developer message.
 * `missingTarget` params: `from` (`welcome`, `next`, `onError`, `noneNext`, `choice`, `intent`, `fallback`),
 * `id` (the welcome's level, choice or intent id), `target`.
 */
export interface ChatTreeIssue {
  message: string;
  code: ChatTreeIssueCode;
  params: Readonly<Record<string, string | number>>;
  nodeId?: string;
  /** Audience whose cut tree has the problem (`validateChatAudiences`); absent for the full tree. */
  audience?: ChatAudience;
}

/**
 * Validates a tree and returns its problems, each tied to its node when it has one (empty
 * array = valid). Same checks and messages as {@link validateTree}.
 *
 * @param tree - Tree to check
 * @param contract - Host contract parts to check names against
 * @returns Problems, in tree order
 */
export function validateTreeIssues(
  tree: ChatTree,
  contract?: ChatTreeContractCheck
): ChatTreeIssue[] {
  const actionNames = contract?.actions?.map((a) => a.name);
  const handoffNames = contract?.actions?.filter((a) => a.handoff === true).map((a) => a.name);
  const lookupNames = contract?.lookups?.map((l) => l.name);
  // A contract given without its optional `sources` declares none.
  const sourceNames = contract ? (contract.sources ?? []).map((s) => s.name) : undefined;
  const factNames = contract?.facts?.map((f) => f.name);
  /**
   * Undeclared facts a condition reads (`channel` and `visited:<node>` are the engine's, `audience`
   * the session's).
   */
  const undeclared = (condition: ChatCondition | undefined): string[] => {
    if (!condition || !factNames || !isValidCondition(condition)) return [];
    const read = new Set<string>();
    conditionFacts(condition, read);
    return [...read].filter(
      (fact) =>
        !BOT_FACTS.has(fact) &&
        !fact.startsWith(CHAT_VISITED_FACT_PREFIX) &&
        !factNames.includes(fact)
    );
  };
  const issues: ChatTreeIssue[] = [];
  /** A target: a tree node, or the engine's hand-over (`CHAT_CONTACT_NODE`). */
  const has = (id: string) => Object.hasOwn(tree.nodes, id) || id === CHAT_CONTACT_NODE;
  /** A generate step answers typed text: only a tree intent may lead to it (« button → action / template »). */
  const generates = (id: string) => Object.hasOwn(tree.nodes, id) && tree.nodes[id]!.kind === 'generate';
  const positive = (n: number) => Number.isFinite(n) && n > 0;

  /** Problems of tree-level parts (no node). */
  const treeIssue = (
    code: ChatTreeIssueCode,
    message: string,
    params: ChatTreeIssue['params'] = {}
  ) => issues.push({ code, message, params });
  const treeRef = (
    where: string,
    from: string,
    id: string | number,
    target: string
  ) => {
    if (from !== 'intent' && generates(target)) {
      treeIssue(
        'generateFromButton',
        `${where} leads to generate step "${target}": only a tree intent may (it answers typed text)`,
        { from, id, target }
      );
    }
    if (!has(target)) {
      treeIssue(
        'missingTarget',
        `${where} points to missing node "${target}"`,
        { from, id, target }
      );
    }
  };

  if (tree.version !== CHAT_TREE_VERSION) {
    treeIssue(
      'version',
      `Tree version ${String(tree.version)} is not supported (expected ${CHAT_TREE_VERSION})`,
      { version: String(tree.version), expected: CHAT_TREE_VERSION }
    );
  }
  const welcome = Object.entries(tree.welcome);
  if (welcome.length === 0) treeIssue('noWelcome', 'Tree has no welcome step');
  for (const [level, node] of welcome) {
    if (node !== undefined) treeRef(`Welcome "${level}"`, 'welcome', level, node);
  }
  if (tree.fallback !== undefined) {
    treeRef('Fallback', 'fallback', '', tree.fallback);
    if (Object.hasOwn(tree.nodes, tree.fallback) && tree.nodes[tree.fallback]!.kind === 'action') {
      treeIssue(
        'fallbackAction',
        `Fallback "${tree.fallback}" is an action step: it would run without a press`,
        { target: tree.fallback }
      );
    }
  }

  for (const [id, node] of Object.entries(tree.nodes)) {
    const where = `Node "${id}"`;
    const error = (
      code: ChatTreeIssueCode,
      message: string,
      params: ChatTreeIssue['params'] = {}
    ) => issues.push({ code, message, params, nodeId: id });
    const ref = (from: string, target: string, choiceId = '') => {
      if (generates(target)) {
        error(
          'generateFromButton',
          `${where} ${choiceId ? `choice "${choiceId}"` : from} leads to generate step "${target}": only a tree intent may (it answers typed text)`,
          { from, id: choiceId, target }
        );
      }
      if (!has(target)) {
        const part = choiceId ? `choice "${choiceId}" next` : from;
        error(
          'missingTarget',
          `${where} ${part} points to missing node "${target}"`,
          {
            from,
            id: choiceId,
            target,
          }
        );
      }
    };
    for (const line of saidLines(node)) {
      if (line.alt !== undefined && line.alt.length + 1 > CHAT_TEXT_WORDINGS_MAX) {
        error(
          'tooManyWordings',
          `${where} text "${line.key}" has ${line.alt.length + 1} wordings (at most ${CHAT_TEXT_WORDINGS_MAX})`,
          { key: line.key, max: CHAT_TEXT_WORDINGS_MAX }
        );
      }
    }
    for (const text of otherTexts(node)) {
      if (text.alt !== undefined) {
        error(
          'altNotAllowed',
          `${where} text "${text.key}" is a label or placeholder: other wordings (alt) apply to the lines a step says`,
          { key: text.key }
        );
      }
    }
    nodeLines(node).forEach((line, index) => {
      if (line.when && !isValidCondition(line.when)) {
        error(
          'invalidCondition',
          `${where} text #${index} has an invalid condition`,
          { part: 'text', id: index + 1 }
        );
      }
      for (const fact of undeclared(line.when)) {
        error(
          'undeclaredFact',
          `${where} text #${index} reads undeclared fact "${fact}"`,
          { part: 'text', id: index + 1, fact }
        );
      }
    });
    switch (node.kind) {
      case 'message':
        if (node.next !== undefined) ref('next', node.next);
        break;
      case 'menu': {
        // WhatsApp list message limit: a longer menu is a wall of rows nobody reads.
        if (node.choices.length > CHAT_LIST_ROWS_MAX) {
          error(
            'menuRows',
            `${where} has ${node.choices.length} buttons (at most ${CHAT_LIST_ROWS_MAX})`,
            { count: node.choices.length, max: CHAT_LIST_ROWS_MAX }
          );
        }
        const seen = new Set<string>();
        for (const choice of node.choices) {
          if (seen.has(choice.id)) {
            error(
              'duplicateChoice',
              `${where} has duplicate choice id "${choice.id}"`,
              {
                id: choice.id,
              }
            );
          }
          seen.add(choice.id);
          ref('choice', choice.next, choice.id);
          // The hand-over reply has no title of its own (`replies.contactButton`); every other one has one.
          if (choice.next === CHAT_CONTACT_NODE ? choice.label : !choice.label) {
            error(
              choice.label ? 'contactChoiceLabel' : 'choiceLabel',
              choice.label
                ? `${where} choice "${choice.id}" leads to ${CHAT_CONTACT_NODE} and has its own label (its title is replies.contactButton)`
                : `${where} choice "${choice.id}" has no label`,
              { id: choice.id }
            );
          }
          if (choice.when && !isValidCondition(choice.when)) {
            error(
              'invalidCondition',
              `${where} choice "${choice.id}" has an invalid condition`,
              { part: 'choice', id: choice.id }
            );
          }
          for (const fact of undeclared(choice.when)) {
            error(
              'undeclaredFact',
              `${where} choice "${choice.id}" reads undeclared fact "${fact}"`,
              { part: 'choice', id: choice.id, fact }
            );
          }
        }
        break;
      }
      case 'action':
        if (node.next !== undefined) ref('next', node.next);
        if (actionNames && !actionNames.includes(node.action)) {
          error(
            'unregisteredAction',
            `${where} uses unregistered action "${node.action}"`,
            {
              name: node.action,
            }
          );
        }
        if (handoffNames?.includes(node.action)) {
          error(
            'handoffNode',
            `${where} runs hand-over action "${node.action}": the hand-over is the engine's, lead to ${CHAT_CONTACT_NODE} instead`,
            { name: node.action }
          );
        }
        break;
      case 'prompt':
        ref('next', node.next);
        if (node.answer === '')
          error('promptAnswer', `${where} needs an answer key`);
        // A tree read from storage can lack it: the type requires it.
        if (typeof node.intent?.key !== 'string' || node.intent.key === '') {
          error(
            'promptIntent',
            `${where} needs an intent (what an answer looks like, for routing typed text)`
          );
        }
        break;
      case 'resolve': {
        if (isScripted(node.level)) {
          error(
            'resolveLevel',
            `${where} is a resolve node and cannot be level L0`
          );
        }
        if (node.next !== undefined) ref('next', node.next);
        if (node.onError !== undefined) ref('onError', node.onError);
        if (lookupNames && !lookupNames.includes(node.resolver)) {
          error(
            'unregisteredResolver',
            `${where} uses unregistered resolver "${node.resolver}"`,
            {
              name: node.resolver,
            }
          );
        }
        break;
      }
      case 'propose': {
        if (node.onError !== undefined) ref('onError', node.onError);
        if (node.noneNext !== undefined) ref('noneNext', node.noneNext);
        if (node.level !== 'L3') {
          error('proposeLevel', `${where} is a propose step and must be level L3`);
        }
        if (sourceNames && !sourceNames.includes(node.source)) {
          error('unregisteredSource', `${where} uses unregistered source "${node.source}"`, {
            name: node.source,
          });
        }
        const cut = node.cut ?? CHAT_PROPOSE.CUT_DEFAULT;
        if (!Number.isInteger(cut) || cut < 0 || cut > CHAT_PROPOSE.CUT_MAX) {
          error('proposeCut', `${where} cut must be an integer from 0 to ${CHAT_PROPOSE.CUT_MAX}`, {
            max: CHAT_PROPOSE.CUT_MAX,
          });
        }
        const max = node.max ?? CHAT_PROPOSE.MAX_DEFAULT;
        if (!Number.isInteger(max) || max < 1 || max > CHAT_CARDS_MAX) {
          error('proposeMax', `${where} max must be an integer from 1 to ${CHAT_CARDS_MAX}`, {
            max: CHAT_CARDS_MAX,
          });
        }
        break;
      }
      case 'generate':
        if (node.next !== undefined) ref('next', node.next);
        if (node.onError !== undefined) ref('onError', node.onError);
        if (node.instructions.length === 0) {
          error('generateInstructions', `${where} is a generate step without instructions`);
        }
        if (!Object.values(AI_TIERS).some(({ id: tier }) => tier === node.tier)) {
          error('generateTier', `${where} uses unknown tier "${String(node.tier)}"`, {
            tier: String(node.tier),
          });
        }
        break;
    }
  }

  for (const intent of tree.intents ?? []) {
    treeRef(`Intent "${intent.id}" next`, 'intent', intent.id, intent.next);
    if ((CHAT_RESERVED_INTENTS as readonly string[]).includes(intent.id)) {
      treeIssue(
        'reservedIntent',
        `Intent "${intent.id}" takes a framework-reserved id (${CHAT_RESERVED_INTENTS.join(', ')})`,
        { id: intent.id }
      );
    }
    for (const fact of undeclared(intent.when)) {
      treeIssue(
        'undeclaredFact',
        `Intent "${intent.id}" reads undeclared fact "${fact}"`,
        { part: 'intent', id: intent.id, fact }
      );
    }
  }
  for (const [id, lines] of Object.entries(tree.replies ?? {})) {
    // `contactButton` is a button title: exactly one line.
    const most = id === 'contactButton' ? 1 : Infinity;
    if (
      !(CHAT_REPLIES as readonly string[]).includes(id) ||
      !lines ||
      lines.length === 0 ||
      lines.length > most
    ) {
      treeIssue(
        'reply',
        `Reply "${id}" is not an engine reply (${CHAT_REPLIES.join(', ')}), has no line, or (contactButton) more than one`,
        { id }
      );
    }
  }
  // Tree-level lines the engine says: the scope and the replies' own lines.
  const treeLines: [string, readonly ChatText[]][] = [
    ['scope', tree.scope ?? []],
    ...Object.entries(tree.replies ?? {}).map(
      ([id, lines]): [string, readonly ChatText[]] => [`replies.${id}`, lines ?? []]
    ),
  ];
  for (const [part, lines] of treeLines) {
    lines.forEach((line, index) => {
      if (line.alt !== undefined && line.alt.length + 1 > CHAT_TEXT_WORDINGS_MAX) {
        treeIssue(
          'tooManyWordings',
          `${part} text "${line.key}" has ${line.alt.length + 1} wordings (at most ${CHAT_TEXT_WORDINGS_MAX})`,
          { key: line.key, max: CHAT_TEXT_WORDINGS_MAX }
        );
      }
      if (line.when && !isValidCondition(line.when)) {
        treeIssue('invalidCondition', `${part} text #${index} has an invalid condition`, {
          part,
          id: index + 1,
        });
      }
      for (const fact of undeclared(line.when)) {
        treeIssue('undeclaredFact', `${part} text #${index} reads undeclared fact "${fact}"`, {
          part,
          id: index + 1,
          fact,
        });
      }
    });
  }
  if (chatTreeTakesText(tree)) {
    if ((tree.scope ?? []).length === 0) {
      treeIssue(
        'noScope',
        'The tree takes typed text and has no scope (what the bot does, said after isAI and joke)'
      );
    }
    if (contract?.actions && !contract.actions.some((action) => action.handoff === true)) {
      treeIssue(
        'noHandoff',
        'The tree takes typed text and the contract has no hand-over action (an action with handoff: true)'
      );
    }
  }
  if (tree.knowledge === true && !chatTreeTakesText(tree)) {
    treeIssue(
      'knowledgeTyping',
      'The tree turns knowledge on and takes no typed text (freeText, a prompt, propose or generate step)'
    );
  }
  if (tree.freeText) {
    for (const fact of undeclared(tree.freeText.when)) {
      treeIssue(
        'undeclaredFact',
        `freeText reads undeclared fact "${fact}"`,
        { part: 'freeText', id: '', fact }
      );
    }
    if (
      tree.freeText.maxMessages !== undefined &&
      !positive(tree.freeText.maxMessages)
    ) {
      treeIssue('freeTextMaxMessages', 'freeText maxMessages must be positive');
    }
  }

  return issues;
}

/**
 * Validates a tree and returns human-readable errors (empty array = valid).
 * Checks: version, a welcome step, every node reference (welcome, next, choice, intent, onError, noneNext),
 * menus with more than `CHAT_LIST_ROWS_MAX` (10) buttons (`menuRows`), duplicate choice ids,
 * action and lookup (resolver) names and the facts conditions read against the given contract
 * parts, resolve nodes at `L0`, prompts without an `intent` (`promptIntent`), a non-positive
 * `freeText.maxMessages`, a tree that takes typed text without `scope` (`noScope`) or (against
 * the contract's actions) without a hand-over action (`noHandoff`), a tree intent with a reserved
 * id (`reservedIntent`), a `replies` entry that is no engine reply or has no line (`reply`),
 * malformed conditions on buttons and on node lines (`ChatText.when`, see {@link isValidCondition}).
 * {@link validateTreeIssues} returns the same problems tied to their node.
 *
 * @param tree - Tree to check
 * @param contract - Host contract parts; each part given is checked
 * @returns Error messages
 */
export function validateTree(
  tree: ChatTree,
  contract?: ChatTreeContractCheck
): string[] {
  return validateTreeIssues(tree, contract).map((issue) => issue.message);
}
