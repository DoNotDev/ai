// packages/features/ai/src/chatbot/contract.ts

/**
 * @fileoverview Host contract checks
 * @description The host contract (`ChatHostContract`, `@donotdev/core`) is declared once in
 * `appConfig.ai.chatbot.contract`, written into the document by the editor and checked at
 * mount: the contract must be well formed (unique names, no reserved fact), and the registered
 * host must implement every name of the release's contract. Pure.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_VISITED_FACT_PREFIX, CHATBOT_SESSION_FACTS } from '@donotdev/core';
import type {
  ChatHostContract,
  ChatHostImplementation,
} from '@donotdev/core';

import type { ChatTreeIssue } from './validateTree';

/** Fact the engine adds itself (`channel`): a contract may not declare it. */
export const CHAT_ENGINE_FACT = 'channel';

/** Facts the bot sets itself: the engine's `channel` and the session's role, tier, signed-in state. */
export const CHAT_RESERVED_FACTS: readonly string[] = [
  CHAT_ENGINE_FACT,
  ...Object.values(CHATBOT_SESSION_FACTS),
];

/** A contract with no app name: a bot on the session facts only (no `contract` in the config). */
export const EMPTY_CHAT_CONTRACT: ChatHostContract = {
  facts: [],
  params: [],
  actions: [],
  lookups: [],
  cards: [],
};

/** Contract parts, in report order. */
const PARTS = ['facts', 'params', 'actions', 'lookups', 'cards'] as const;

/**
 * Problems of a contract (empty = well formed): a duplicate or empty name within a part
 * (`contractDuplicate`), a fact the bot sets itself (`channel`, `role`, `tier`, `signedIn`,
 * `visited:…`: `contractReserved`).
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
 * a newer contract than the published version).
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
  for (const part of PARTS) {
    for (const { name } of contract[part]) {
      if (!host[part].includes(name)) missing.push(`${part}: ${name}`);
    }
  }
  return missing;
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
