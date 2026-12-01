// packages/features/ai/src/chatbot/conditions.ts

/**
 * @fileoverview Chatbot condition evaluation
 * @description Evaluates the data guards (`ChatCondition`) of a chatbot tree against facts.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ChatCondition, ChatFacts } from '@donotdev/core';

/**
 * Evaluates a condition. A missing fact compares as `null`; `gt`/`gte`/`lt`/`lte` are
 * false unless the fact is a number; `truthy`/`falsy` follow JS semantics.
 * `all: []` is true, `any: []` is false.
 *
 * @param cond - The guard
 * @param facts - Facts to evaluate against
 * @returns Whether the guard holds
 */
export function evaluateCondition(
  cond: ChatCondition,
  facts: ChatFacts
): boolean {
  if ('all' in cond) return cond.all.every((c) => evaluateCondition(c, facts));
  if ('any' in cond) return cond.any.some((c) => evaluateCondition(c, facts));
  if ('not' in cond) return !evaluateCondition(cond.not, facts);

  const actual = facts[cond.fact] ?? null;
  switch (cond.op) {
    case 'eq':
      return actual === cond.value;
    case 'neq':
      return actual !== cond.value;
    case 'gt':
      return typeof actual === 'number' && actual > cond.value;
    case 'gte':
      return typeof actual === 'number' && actual >= cond.value;
    case 'lt':
      return typeof actual === 'number' && actual < cond.value;
    case 'lte':
      return typeof actual === 'number' && actual <= cond.value;
    case 'in':
      return cond.value.includes(actual);
    case 'truthy':
      return Boolean(actual);
    case 'falsy':
      return !actual;
  }
}
