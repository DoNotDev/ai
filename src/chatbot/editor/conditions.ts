// packages/features/ai/src/chatbot/editor/conditions.ts

/**
 * @fileoverview Conditions in plain words
 * @description Turns a `ChatCondition` ("who sees this button") into a sentence for the editor,
 * and converts between a condition and the editor's flat clause list (all / any of simple fact
 * tests). Translation comes from the caller (`t` of the `ai` namespace). No React.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_VISITED_FACT_PREFIX, CHATBOT_SESSION_FACTS } from '@donotdev/core';
import type { ChatCondition, ChatFactValue } from '@donotdev/core';

/** A fact the app supplies, offered in the condition editor. */
export interface ChatEditorFact {
  /** Fact name (`signedIn`, `orderCount`). */
  name: string;
  /** Translated label shown to the admin (`Signed in`). */
  label: string;
  /** Value type: picks the comparisons offered. */
  type: 'boolean' | 'number' | 'string';
}

/** Translate function of the `ai` namespace (keys under `chatbotEditor`). */
export type ChatEditorTranslate = (
  key: string,
  options?: Record<string, unknown>
) => string;

/** Comparison of one clause. */
export type ChatClauseOp =
  'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'truthy' | 'falsy';

/** One simple fact test, as the editor shows it (`value` as typed; `in`: comma-separated). */
export interface ChatClause {
  fact: string;
  op: ChatClauseOp;
  value: string;
}

/** A condition the editor can show as a flat clause list, or `null` (everyone). */
export interface ChatClauseList {
  mode: 'all' | 'any';
  clauses: ChatClause[];
}

/** Comparisons offered per fact type. */
export const CHAT_CLAUSE_OPS: Readonly<
  Record<ChatEditorFact['type'], readonly ChatClauseOp[]>
> = {
  boolean: ['truthy', 'falsy'],
  number: ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'truthy', 'falsy'],
  string: ['eq', 'neq', 'in', 'truthy', 'falsy'],
};

/**
 * Facts the bot adds on its own: the session's `role`, `tier` and `signedIn` (fixed per release,
 * `signedIn` from the role: a condition on them cuts the tree, enforced by the database), the
 * engine's `channel` and
 * `visited:<nodeId>` for every node.
 *
 * @param nodeIds - Node ids of the tree
 * @param t - Translate (`ai` namespace)
 * @returns Built-in facts
 */
export function getBuiltinChatFacts(
  nodeIds: readonly string[],
  t: ChatEditorTranslate
): ChatEditorFact[] {
  return [
    { name: CHATBOT_SESSION_FACTS.ROLE, label: t('chatbotEditor.fact.role'), type: 'string' },
    { name: CHATBOT_SESSION_FACTS.TIER, label: t('chatbotEditor.fact.tier'), type: 'string' },
    {
      name: CHATBOT_SESSION_FACTS.SIGNED_IN,
      label: t('chatbotEditor.fact.signedIn'),
      type: 'boolean',
    },
    { name: 'channel', label: t('chatbotEditor.fact.channel'), type: 'string' },
    ...nodeIds.map((id) => ({
      name: `${CHAT_VISITED_FACT_PREFIX}${id}`,
      label: t('chatbotEditor.fact.visited', { node: id }),
      type: 'boolean' as const,
    })),
  ];
}

const formatValue = (value: ChatFactValue): string =>
  value === null ? '∅' : String(value);

/**
 * Describes a condition in plain words ("Signed in: yes and Orders: more than 0").
 *
 * @param condition - Condition, or undefined (everyone)
 * @param facts - Known facts (labels); unknown facts show their name
 * @param t - Translate (`ai` namespace)
 * @param language - UI language (list joining)
 * @returns Sentence
 */
export function describeChatCondition(
  condition: ChatCondition | undefined,
  facts: readonly ChatEditorFact[],
  t: ChatEditorTranslate,
  language: string
): string {
  if (!condition) return t('chatbotEditor.condition.everyone');
  const label = (name: string) =>
    facts.find((fact) => fact.name === name)?.label ?? name;
  const join = (
    items: readonly ChatCondition[],
    type: 'conjunction' | 'disjunction'
  ) =>
    new Intl.ListFormat(language, { type }).format(
      items.map((item) => describeChatCondition(item, facts, t, language))
    );
  if ('all' in condition) return join(condition.all, 'conjunction');
  if ('any' in condition) return join(condition.any, 'disjunction');
  if ('not' in condition) {
    return t('chatbotEditor.condition.not', {
      condition: describeChatCondition(condition.not, facts, t, language),
    });
  }
  const fact = label(condition.fact);
  switch (condition.op) {
    case 'truthy':
    case 'falsy':
      return t(`chatbotEditor.condition.${condition.op}`, { fact });
    case 'in':
      return t('chatbotEditor.condition.in', {
        fact,
        value: new Intl.ListFormat(language, { type: 'disjunction' }).format(
          condition.value.map(formatValue)
        ),
      });
    default:
      return t(`chatbotEditor.condition.${condition.op}`, {
        fact,
        value: formatValue(condition.value),
      });
  }
}

/** A clause from a simple condition, or `null` when it is not a single fact test. */
function toClause(condition: ChatCondition): ChatClause | null {
  if (!('fact' in condition)) return null;
  switch (condition.op) {
    case 'truthy':
    case 'falsy':
      return { fact: condition.fact, op: condition.op, value: '' };
    case 'in':
      return {
        fact: condition.fact,
        op: 'in',
        value: condition.value.map(formatValue).join(', '),
      };
    default:
      return {
        fact: condition.fact,
        op: condition.op,
        value: formatValue(condition.value),
      };
  }
}

/**
 * The clause list of a condition the editor can edit: one fact test, or `all` / `any` of fact
 * tests. `undefined` (everyone) gives an empty `all` list; a deeper condition (`not`, nesting)
 * gives `null`: the editor shows it read-only and offers to replace it.
 *
 * @param condition - Condition
 * @returns Clause list, or null when not editable as clauses
 */
export function toChatClauses(
  condition: ChatCondition | undefined
): ChatClauseList | null {
  if (!condition) return { mode: 'all', clauses: [] };
  const many = (
    items: readonly ChatCondition[],
    mode: ChatClauseList['mode']
  ) => {
    const clauses = items.map(toClause);
    return clauses.every((clause): clause is ChatClause => clause !== null)
      ? { mode, clauses }
      : null;
  };
  if ('all' in condition) return many(condition.all, 'all');
  if ('any' in condition) return many(condition.any, 'any');
  const clause = toClause(condition);
  return clause ? { mode: 'all', clauses: [clause] } : null;
}

/** A clause value typed by the admin, as the fact's type. */
function parseValue(
  value: string,
  type: ChatEditorFact['type']
): ChatFactValue {
  const trimmed = value.trim();
  if (type === 'number') {
    const n = Number(trimmed);
    return trimmed !== '' && Number.isFinite(n) ? n : null;
  }
  if (type === 'boolean') return trimmed === 'true';
  return trimmed;
}

/**
 * Whether a clause is complete (fact chosen, a valid value for comparisons that need one).
 *
 * @param clause - Clause
 * @param type - Type of its fact
 */
export function isChatClauseComplete(
  clause: ChatClause,
  type: ChatEditorFact['type']
): boolean {
  if (!clause.fact) return false;
  if (clause.op === 'truthy' || clause.op === 'falsy') return true;
  if (clause.op === 'in')
    return clause.value.split(',').some((part) => part.trim() !== '');
  const value = parseValue(clause.value, type);
  return value !== null && value !== '';
}

/**
 * Builds the condition of a clause list (`null` = everyone). Incomplete clauses are skipped.
 *
 * @param list - Clause list
 * @param typeOf - Type of a fact (`string` when unknown)
 * @returns Condition, or null when no clause is complete
 */
export function fromChatClauses(
  list: ChatClauseList,
  typeOf: (fact: string) => ChatEditorFact['type']
): ChatCondition | null {
  const conditions: ChatCondition[] = [];
  for (const clause of list.clauses) {
    const type = typeOf(clause.fact);
    if (!isChatClauseComplete(clause, type)) continue;
    const { fact, op } = clause;
    switch (op) {
      case 'truthy':
      case 'falsy':
        conditions.push({ fact, op });
        break;
      case 'in':
        conditions.push({
          fact,
          op,
          value: clause.value
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part !== '')
            .map((part) => parseValue(part, type)),
        });
        break;
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte': {
        const value = parseValue(clause.value, 'number');
        if (typeof value === 'number') conditions.push({ fact, op, value });
        break;
      }
      case 'eq':
      case 'neq':
        conditions.push({ fact, op, value: parseValue(clause.value, type) });
        break;
    }
  }
  if (conditions.length === 0) return null;
  if (conditions.length === 1) return conditions[0] ?? null;
  return list.mode === 'all' ? { all: conditions } : { any: conditions };
}
