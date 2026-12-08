// packages/features/ai/src/chatbot/contract.ts

/**
 * @fileoverview Host contract checks
 * @description The host contract (`ChatHostContract`, `@donotdev/core`) is declared once in
 * `appConfig.ai.chatbot.contract`, written into the document by the editor and checked at
 * mount: the contract must be well formed (unique names, no reserved fact, audiences with
 * rules a visitor can pass), and the registered
 * host must implement every name of the release's contract. Pure.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_APP_PARAM,
  CHAT_AUDIENCES,
  CHAT_VISITED_FACT_PREFIX,
  CHATBOT_SESSION_FACTS,
  COMMON_TIER_CONFIGS,
  USER_ROLES,
} from '@donotdev/core';
import type {
  ChatHostContract,
  ChatHostImplementation,
} from '@donotdev/core';

import type { ChatHostParams } from './host';
import type { ChatTextParams } from './react/helpers';
import type { ChatTreeIssue } from './validateTree';

/** Fact the engine adds itself (`channel`): a contract may not declare it. */
export const CHAT_ENGINE_FACT = 'channel';

/** Facts the bot sets itself: the engine's `channel` and the session's audience. */
export const CHAT_RESERVED_FACTS: readonly string[] = [
  CHAT_ENGINE_FACT,
  ...Object.values(CHATBOT_SESSION_FACTS),
];

/** A contract with no app name and no audience: every visitor `public` (no `contract` in the config). */
export const EMPTY_CHAT_CONTRACT: ChatHostContract = {
  facts: [],
  params: [],
  actions: [],
  lookups: [],
  cards: [],
};

/** Contract parts, in report order. */
const PARTS = ['facts', 'params', 'actions', 'lookups', 'cards'] as const;

/** Contract parts a host implements (checked at mount): every part but the live values. */
const HOST_PARTS = ['facts', 'actions', 'lookups', 'cards'] as const;

/** Keys of an audience's rule (`ChatAudienceRule`). */
const ACCESS_RULE_KEYS: readonly string[] = ['required', 'role', 'tier'];

/**
 * Why an audience's rule is refused, or null: a key other than `required`, `role`, `tier`
 * (a `validate` function cannot run in the database); a rule every visitor passes (no
 * `required: true`, no role, no tier: the level would be `public`); a role that is not a
 * `USER_ROLES` value or a tier without a `COMMON_TIER_CONFIGS` level (nobody would pass it,
 * `can.navigate` semantics).
 */
function accessRuleProblem(rule: unknown): string | null {
  if (typeof rule !== 'object' || rule === null) return 'not a rule object';
  const extra = Object.keys(rule).filter((key) => !ACCESS_RULE_KEYS.includes(key));
  if (extra.length > 0) return `unknown keys ${extra.join(', ')} (allowed: required, role, tier)`;
  const { required, role, tier } = rule as Record<string, unknown>;
  if (required !== undefined && typeof required !== 'boolean') return '`required` is not a boolean';
  if (role !== undefined && !(Object.values(USER_ROLES) as unknown[]).includes(role)) {
    return `unknown role ${JSON.stringify(role)}`;
  }
  if (tier !== undefined && !(typeof tier === 'string' && Object.hasOwn(COMMON_TIER_CONFIGS, tier))) {
    return `unknown tier ${JSON.stringify(tier)}`;
  }
  if (required !== true && role === undefined && tier === undefined) {
    return 'every visitor passes it (set required: true, a role or a tier)';
  }
  return null;
}

/**
 * Problems of a contract (empty = well formed): a duplicate or empty name within a part
 * (`contractDuplicate`), a source whose card kinds the contract's cards lack
 * (`contractSourceCard`), a fact the bot sets itself (`channel`, `audience`, `visited:…`) or a
 * live value it sets itself (`app`, `CHAT_APP_PARAM`): `contractReserved`, an audience that is not `customer`, `pro` or `staff`, or whose
 * rule is refused (`contractAudience`, params `audience`, `problem`: see `ChatAudienceRule`).
 *
 * @param contract - Host contract
 * @returns Problems (tree-level: no node)
 */
export function validateChatContract(
  contract: ChatHostContract
): ChatTreeIssue[] {
  const issues: ChatTreeIssue[] = [];
  for (const part of PARTS) {
    const seen = new Set<string>();
    for (const { name } of contract[part]) {
      if (seen.has(name) || name === '') {
        issues.push({
          code: 'contractDuplicate',
          message: `Contract ${part}: name "${name}" is empty or declared twice`,
          params: { part, name },
        });
      }
      seen.add(name);
    }
  }
  const sources = new Set<string>();
  const cards = contract.cards.map((card) => card.name);
  for (const source of contract.sources ?? []) {
    if (sources.has(source.name) || source.name === '') {
      issues.push({
        code: 'contractDuplicate',
        message: `Contract sources: name "${source.name}" is empty or declared twice`,
        params: { part: 'sources', name: source.name },
      });
    }
    sources.add(source.name);
    for (const card of [source.card, ...(source.groupCard ? [source.groupCard] : [])]) {
      if (!cards.includes(card)) {
        issues.push({
          code: 'contractSourceCard',
          message: `Contract source "${source.name}" renders with card "${card}", which the contract's cards do not declare`,
          params: { name: source.name, card },
        });
      }
    }
  }
  for (const param of contract.params) {
    if (param.name === CHAT_APP_PARAM) {
      issues.push({
        code: 'contractReserved',
        message: `Contract live value "${param.name}" is reserved to the bot (the app's name)`,
        params: { name: param.name },
      });
    }
  }
  for (const fact of contract.facts) {
    if (
      CHAT_RESERVED_FACTS.includes(fact.name) ||
      fact.name.startsWith(CHAT_VISITED_FACT_PREFIX)
    ) {
      issues.push({
        code: 'contractReserved',
        message: `Contract fact "${fact.name}" is reserved to the bot`,
        params: { name: fact.name },
      });
    }
  }
  for (const [level, rule] of Object.entries(contract.audiences ?? {})) {
    const problem =
      level === 'public' || !(CHAT_AUDIENCES as readonly string[]).includes(level)
        ? 'not a level above public (customer, pro, staff)'
        : accessRuleProblem(rule);
    if (problem !== null) {
      issues.push({
        code: 'contractAudience',
        message: `Contract audience "${level}": ${problem}`,
        params: { audience: level, problem },
      });
    }
  }
  return issues;
}

/**
 * Names of the contract's actions flagged `handoff` (the admin statistics count a conversation
 * ending on one as handed to a person).
 *
 * @param contract - Host contract (absent: none)
 * @returns Action names
 */
export const chatHandoffActions = (
  contract: ChatHostContract | undefined
): string[] =>
  (contract?.actions ?? [])
    .filter((action) => action.handoff === true)
    .map((action) => action.name);

/**
 * What a release's contract asks that the registered host does not implement: one line per
 * missing name (`facts: cartCount`). Extra host names are allowed (a host may already implement
 * a newer contract than the published version). Live values (`params`) are never checked: an
 * unset one renders empty ({@link chatLiveParams}), it never hides the bot.
 *
 * @param contract - The release's contract
 * @param host - Names the host implements
 * @returns Missing names (empty = the host implements the contract)
 */
export function findChatHostMismatches(
  contract: ChatHostContract,
  host: ChatHostImplementation
): string[] {
  const missing: string[] = [];
  for (const part of HOST_PARTS) {
    for (const { name } of contract[part]) {
      if (!host[part].includes(name)) missing.push(`${part}: ${name}`);
    }
  }
  return missing;
}

/**
 * The live values tenant texts are translated with: the app's name (`app`, `CHAT_APP_PARAM`),
 * then the host's values, every unset one (absent, `undefined` or `null`) as `''`, including each
 * contract live value the host left out. An unset value never shows a raw `{{name}}` and never
 * hides the bot: the tree hides the line through the matching fact.
 *
 * @param contract - The release's contract
 * @param params - The host's live values (absent: none)
 * @param app - The app's name (`appConfig.app.name`)
 * @returns Values for `app` and every host and contract name
 *
 * @example
 * ```ts
 * chatLiveParams(contract, { minimum: null, carriers: ['DHL'] }, 'My shop');
 * // { app: 'My shop', minimum: '', carriers: ['DHL'], countries: '' }
 * ```
 */
export function chatLiveParams(
  contract: ChatHostContract,
  params: ChatHostParams | undefined,
  app: string
): ChatTextParams {
  const values: Record<string, ChatTextParams[string]> = { [CHAT_APP_PARAM]: app };
  for (const { name } of contract.params) values[name] = '';
  for (const [name, value] of Object.entries(params ?? {})) {
    values[name] = value ?? '';
  }
  return values;
}

/**
 * Throws when the registered host does not implement the release's contract (fail loud at mount).
 *
 * @param contract - The release's contract
 * @param host - Names the host implements
 * @throws {Error} Listing every missing name
 */
export function assertChatHost(
  contract: ChatHostContract,
  host: ChatHostImplementation
): void {
  const missing = findChatHostMismatches(contract, host);
  if (missing.length > 0) {
    throw new Error(
      `Chatbot host does not implement the published contract: ${missing.join(', ')}`
    );
  }
}
