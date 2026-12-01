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
  CHAT_LIST_ROWS_MAX,
  CHAT_TREE_VERSION,
  CHAT_VISITED_FACT_PREFIX,
  CHATBOT_SESSION_FACTS,
} from '@donotdev/core';
import type {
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
 * a value of the operator's type; `all` / `any` / `not` checked recursively.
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
  if (node.kind === 'resolve' || node.text === undefined) return [];
  return 'key' in node.text ? [node.text] : node.text;
}

/**
 * The names a tree is checked against: any part of the host contract (`ChatHostContract`,
 * `@donotdev/core`). Each part given is checked (`actions`, `lookups`, `facts`); a part left out
 * is not.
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
 * `contractDuplicate`, `contractReserved` and `noContract` from the host contract checks
 * (`validateChatContract`, `validateChatAudiences`).
 */
export type ChatTreeIssueCode =
  | 'version'
  | 'noRoots'
  | 'missingTarget'
  | 'duplicateChoice'
  | 'menuRows'
  | 'buttonTitle'
  | 'duplicateField'
  | 'unregisteredAction'
  | 'unregisteredResolver'
  | 'textFieldMaxLength'
  | 'imageFieldAccept'
  | 'imageFieldMaxBytes'
  | 'promptAnswer'
  | 'promptMaxLength'
  | 'resolveLevel'
  | 'freeTextMaxLength'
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
  | 'noContract';

/**
 * One validation problem. `nodeId` names the node it belongs to (an editor shows it on that
 * node); absent for tree-level problems (version, roots, intents, free text). `code` and
 * `params` let a UI translate it; `message` is the English developer message.
 * `missingTarget` params: `from` (`root`, `next`, `onError`, `choice`, `intent`, `fallback`),
 * `id` (root position, choice or intent id), `target`.
 */
export interface ChatTreeIssue {
  message: string;
  code: ChatTreeIssueCode;
  params: Readonly<Record<string, string | number>>;
  nodeId?: string;
  /** Audience (`role/tier`) whose cut tree has the problem (`validateChatAudiences`); absent for the full tree. */
  audience?: string;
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
  const lookupNames = contract?.lookups?.map((l) => l.name);
  const factNames = contract?.facts?.map((f) => f.name);
  /**
   * Undeclared facts a condition reads (`channel` and `visited:<node>` are the engine's, `role`,
   * `tier` and `signedIn` the session's).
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
  const has = (id: string) => Object.hasOwn(tree.nodes, id);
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
  if (tree.roots.length === 0) treeIssue('noRoots', 'Tree has no roots');
  tree.roots.forEach((root, i) => {
    treeRef(`Root #${i}`, 'root', i + 1, root.node);
    for (const fact of undeclared(root.when)) {
      treeIssue('undeclaredFact', `Root #${i} reads undeclared fact "${fact}"`, {
        part: 'root',
        id: i + 1,
        fact,
      });
    }
  });

  for (const [id, node] of Object.entries(tree.nodes)) {
    const where = `Node "${id}"`;
    const error = (
      code: ChatTreeIssueCode,
      message: string,
      params: ChatTreeIssue['params'] = {}
    ) => issues.push({ code, message, params, nodeId: id });
    const ref = (from: string, target: string, choiceId = '') => {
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
        break;
      case 'ask': {
        ref('next', node.next);
        const seen = new Set<string>();
        for (const field of node.fields) {
          if (seen.has(field.id)) {
            error(
              'duplicateField',
              `${where} has duplicate field id "${field.id}"`,
              {
                id: field.id,
              }
            );
          }
          seen.add(field.id);
          if (field.kind === 'text' && !positive(field.maxLength)) {
            error(
              'textFieldMaxLength',
              `${where} text field "${field.id}" needs a positive maxLength`,
              { id: field.id }
            );
          }
          if (field.kind === 'image') {
            if (field.accept.length === 0) {
              error(
                'imageFieldAccept',
                `${where} image field "${field.id}" needs accepted types`,
                {
                  id: field.id,
                }
              );
            }
            if (!positive(field.maxBytes)) {
              error(
                'imageFieldMaxBytes',
                `${where} image field "${field.id}" needs a positive maxBytes`,
                { id: field.id }
              );
            }
          }
        }
        break;
      }
      case 'prompt':
        ref('next', node.next);
        if (node.answer === '')
          error('promptAnswer', `${where} needs an answer key`);
        if (!positive(node.maxLength)) {
          error('promptMaxLength', `${where} needs a positive maxLength`);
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
        ref('onError', node.onError);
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
    }
  }

  for (const intent of tree.intents ?? []) {
    treeRef(`Intent "${intent.id}" next`, 'intent', intent.id, intent.next);
    for (const fact of undeclared(intent.when)) {
      treeIssue(
        'undeclaredFact',
        `Intent "${intent.id}" reads undeclared fact "${fact}"`,
        { part: 'intent', id: intent.id, fact }
      );
    }
  }
  if (tree.freeText) {
    treeRef('freeText fallback', 'fallback', '', tree.freeText.fallback);
    for (const fact of undeclared(tree.freeText.when)) {
      treeIssue(
        'undeclaredFact',
        `freeText reads undeclared fact "${fact}"`,
        { part: 'freeText', id: '', fact }
      );
    }
    if (!positive(tree.freeText.maxLength)) {
      treeIssue('freeTextMaxLength', 'freeText needs a positive maxLength');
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
 * Checks: version, roots, every node reference (root, next, choice, intent, onError,
 * freeText fallback), menus with more than `CHAT_LIST_ROWS_MAX` (10) buttons (`menuRows`),
 * duplicate choice and field ids, action and lookup (resolver) names and the
 * facts conditions read against the given contract parts, resolve nodes at `L0`, text fields and free text without a positive `maxLength`,
 * image fields without accepted types or a positive `maxBytes`, a non-positive `freeText.maxMessages`,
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
