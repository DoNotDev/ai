// packages/features/ai/src/chatbot/stored.ts

/**
 * @fileoverview Stored bot rows
 * @description Stored JSON is untrusted: a document, a release row or a turn row read back
 * through the CRUD layer (rows of the bot's entities) is checked here
 * and turned into the core types, or throws (fail loud, never skipped). The tree's content was
 * validated by the editor before publishing; here only its outline is checked. Pure.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_AUDIENCES,
  CHAT_CHANNELS,
  CHAT_CSAT_SCORES,
  CHAT_LEVELS,
  CHAT_RATINGS,
} from '@donotdev/core';
import type {
  ChatAudience,
  ChatCsatScore,
  ChatOutput,
  ChatRating,
  ChatDevice,
  ChatEntry,
  ChatFactValue,
  ChatConversationSummary,
  ChatHostContract,
  ChatRelease,
  ChatStoredTurn,
  ChatTree,
  ChatTreeDocument,
  ChatTurnRecord,
} from '@donotdev/core';

import type { ChatHistoryTurn } from './history';
import { storedChatOutputs } from './history';

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fail(what: string, reason: string): never {
  throw new Error(`Stored chatbot ${what} is malformed: ${reason}`);
}

/**
 * Checks an answer rating in a stored turn's input (`rating`, `ratedSeq`, `ratedConversationId`):
 * guest-written values that feed the statistics and the history.
 */
function checkRating(what: string, input: Json): void {
  if (input.rating === undefined && input.ratedSeq === undefined) return;
  if (input.rating !== null && !CHAT_RATINGS.includes(input.rating as ChatRating)) {
    fail(what, `input.rating must be one of ${CHAT_RATINGS.join(', ')} or null`);
  }
  if (
    typeof input.ratedSeq !== 'number' ||
    !Number.isInteger(input.ratedSeq) ||
    input.ratedSeq < 1
  ) {
    fail(what, 'input.ratedSeq must be a positive integer');
  }
  if (input.ratedConversationId !== undefined && typeof input.ratedConversationId !== 'string') {
    fail(what, 'input.ratedConversationId must be a string');
  }
}

function text(what: string, row: Json, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || value === '')
    fail(what, `${key} must be a non-empty string`);
  return value;
}

function integer(what: string, row: Json, key: string, min: number): number {
  // numeric columns may come back as strings from some drivers
  const raw = row[key];
  const value = typeof raw === 'string' && raw !== '' ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min)
    fail(what, `${key} must be an integer >= ${min}`);
  return value;
}

/** Outline of a tree: version, welcome object, nodes object. */
function tree(what: string, value: unknown): ChatTree {
  if (
    !isObject(value) ||
    typeof value.version !== 'number' ||
    !isObject(value.welcome) ||
    !isObject(value.nodes)
  ) {
    fail(what, 'tree must have a version, welcome (object) and nodes (object)');
  }
  // why: outline checked above; the nodes were validated by the editor at publish time.
  return value as unknown as ChatTree;
}

/** Flat key → text. */
function texts(what: string, value: unknown): Record<string, string> {
  if (!isObject(value) || !Object.values(value).every((t) => typeof t === 'string'))
    fail(what, 'texts must map keys to strings');
  return value as Record<string, string>;
}

function config(
  what: string,
  value: unknown
): Readonly<Record<string, ChatFactValue>> | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    !isObject(value) ||
    !Object.values(value).every(
      (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v)
    )
  ) {
    fail(what, 'config must map names to strings, numbers, booleans or null');
  }
  return value as Readonly<Record<string, ChatFactValue>>;
}

const NAMED_PARTS = ['facts', 'params', 'actions', 'lookups', 'cards'] as const;

/** A host contract: every part a list of `{ name }` entries; `nodes`, when given, a list of ids. */
function contract(what: string, value: unknown): ChatHostContract {
  if (!isObject(value)) fail(what, 'contract must be an object');
  const named = (list: unknown) =>
    Array.isArray(list) &&
    list.every((item) => isObject(item) && typeof item.name === 'string');
  if (!NAMED_PARTS.every((part) => named(value[part])))
    fail(what, 'contract parts must be lists of named entries');
  if (
    value.nodes !== undefined &&
    !(Array.isArray(value.nodes) && value.nodes.every((id) => typeof id === 'string'))
  ) {
    fail(what, 'contract nodes must be a list of node ids');
  }
  // why: every part checked above (lists of `{ name }` entries); labels, types and flags are display data.
  return value as unknown as ChatHostContract;
}

/**
 * A stored document (`chatbot_documents.document`, the publish function's result).
 *
 * @param raw - Stored JSON
 * @returns The document
 * @throws {Error} A malformed document
 */
export function parseChatTreeDocument(raw: unknown): ChatTreeDocument {
  const what = 'document';
  if (!isObject(raw)) fail(what, 'not an object');
  if (!isObject(raw.messages)) fail(what, 'messages must be an object');
  const messages: Record<string, Record<string, string>> = {};
  for (const [language, values] of Object.entries(raw.messages)) {
    messages[language] = texts(what, values);
  }
  const settings = config(what, raw.config);
  return {
    tenantId: text(what, raw, 'tenantId'),
    namespace: text(what, raw, 'namespace'),
    version: integer(what, raw, 'version', 0),
    tree: tree(what, raw.tree),
    messages,
    ...(settings ? { config: settings } : {}),
    ...(raw.contract === undefined
      ? {}
      : { contract: contract(what, raw.contract) }),
  };
}

/**
 * A release row as the CRUD layer returns it (entity field names of `chatbotReleaseEntity`).
 *
 * @param row - CRUD row
 * @returns The release
 * @throws {Error} A malformed row
 */
export function parseChatRelease(row: unknown): ChatRelease {
  const what = 'release';
  if (!isObject(row)) fail(what, 'not an object');
  const settings = config(what, row.config);
  return {
    tenantId: text(what, row, 'tenantId'),
    version: integer(what, row, 'version', 1),
    audience: audienceOf(what, row),
    language: text(what, row, 'language'),
    namespace: text(what, row, 'namespace'),
    tree: tree(what, row.tree),
    messages: texts(what, row.messages),
    contract: contract(what, row.contract),
    ...(settings ? { config: settings } : {}),
  };
}

const LEVELS: readonly string[] = Object.values(CHAT_LEVELS);
const CHANNELS: readonly string[] = Object.values(CHAT_CHANNELS);

/** ISO string of a stored timestamp (string or Date). */
function instant(what: string, value: unknown, key = 'at'): string {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string'
        ? new Date(value)
        : null;
  if (!date || Number.isNaN(date.getTime()))
    fail(what, `${key} must be a timestamp`);
  return date.toISOString();
}

const ENTRIES: readonly string[] = ['launcher', 'teaser', 'link'];
const DEVICES: readonly string[] = ['phone', 'desktop'];

function optionalOf<T extends string>(
  what: string,
  row: Json,
  key: string,
  allowed: readonly string[]
): T | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !allowed.includes(value))
    fail(what, `${key} must be one of ${allowed.join(', ')}`);
  return value as T;
}

/** The audience of a release row (`CHAT_AUDIENCES`). */
const audienceOf = (what: string, row: Json): ChatAudience => {
  const level = optionalOf<ChatAudience>(what, row, 'audience', CHAT_AUDIENCES);
  if (level === null) fail(what, `audience must be one of ${CHAT_AUDIENCES.join(', ')}`);
  return level;
};

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/**
 * A turn row as the CRUD layer returns it (entity field names of `chatbotTurnEntity`). The JSON
 * parts (`input`, `outputs`, `cost`) are checked for their shape only (object, array, object):
 * the entity's field schemas bound their size, not their inner fields; displayed texts read
 * verbatim (`storedChatOutputs`: one without its `rendered` shows "no longer available"); except what the
 * statistics count: an answer rating (`input.rating` `up` / `down` / null with a positive integer
 * `input.ratedSeq`) and the former end rating's score (`input.csat.score`, 1-3, stored before
 * 2026-12-04).
 *
 * @param row - CRUD row
 * @returns The stored turn (`userId`: the login, `createdById`)
 * @throws {Error} A malformed row
 */
export function parseChatStoredTurn(row: unknown): ChatStoredTurn {
  const what = 'turn';
  if (!isObject(row)) fail(what, 'not an object');
  const actor = row.actor;
  const level = row.level;
  const channel = row.channel;
  if (actor !== 'user' && actor !== 'bot') fail(what, 'actor must be user or bot');
  if (typeof level !== 'string' || !LEVELS.includes(level))
    fail(what, 'level must be L0 to L3');
  if (typeof channel !== 'string' || !CHANNELS.includes(channel))
    fail(what, 'channel must be web or voice');
  const input = row.input ?? null;
  const outputs = row.outputs ?? null;
  const cost = row.cost ?? null;
  if (input !== null && !isObject(input)) fail(what, 'input must be an object');
  // Ratings feed the statistics (guest-written): checked.
  if (input !== null) checkRating(what, input);
  if (input !== null && input.csat !== undefined) {
    const score = isObject(input.csat) ? input.csat.score : undefined;
    if (!CHAT_CSAT_SCORES.includes(score as ChatCsatScore)) {
      fail(what, `input.csat.score must be one of ${CHAT_CSAT_SCORES.join(', ')}`);
    }
  }
  if (outputs !== null && !Array.isArray(outputs))
    fail(what, 'outputs must be an array');
  if (cost !== null && !isObject(cost)) fail(what, 'cost must be an object');
  const treeVersion =
    row.treeVersion === null || row.treeVersion === undefined
      ? undefined
      : integer(what, row, 'treeVersion', 0);
  // why: scalar fields and JSON shapes checked above; inner JSON fields are as the bot wrote them.
  const record = {
    conversationId: text(what, row, 'conversationId'),
    tenantId: text(what, row, 'tenantId'),
    ...(treeVersion === undefined ? {} : { treeVersion }),
    seq: integer(what, row, 'seq', 1),
    at: instant(what, row.at),
    channel,
    actor,
    nodeId: text(what, row, 'nodeId'),
    level,
    ...(input ? { input } : {}),
    ...(outputs ? { outputs: storedChatOutputs(outputs as ChatOutput[]) } : {}),
    ...(cost ? { cost } : {}),
    ...(row.ended === true ? { ended: true } : {}),
  } as unknown as ChatTurnRecord;
  return {
    ...record,
    userId: optionalText(row.createdById),
    page: optionalText(row.page),
    language: optionalText(row.language),
    audience: optionalOf<ChatAudience>(what, row, 'audience', CHAT_AUDIENCES),
    entry: optionalOf<ChatEntry>(what, row, 'entry', ENTRIES),
    device: optionalOf<ChatDevice>(what, row, 'device', DEVICES),
  };
}

/**
 * A turn row as a signed-in visitor reads it (their own, the `user` fields of
 * `chatbotTurnEntity`): what a stored conversation is redrawn and rebuilt from. `input` and
 * `outputs` are checked for their shape (object, array), plus the rating; displayed texts read
 * verbatim (`storedChatOutputs`).
 *
 * @param row - CRUD row
 * @returns The history turn
 * @throws {Error} A malformed row
 */
export function parseChatHistoryTurn(row: unknown): ChatHistoryTurn {
  const what = 'history turn';
  if (!isObject(row)) fail(what, 'not an object');
  const actor = row.actor;
  if (actor !== 'user' && actor !== 'bot') fail(what, 'actor must be user or bot');
  const input = row.input ?? null;
  const outputs = row.outputs ?? null;
  if (input !== null && !isObject(input)) fail(what, 'input must be an object');
  if (outputs !== null && !Array.isArray(outputs)) fail(what, 'outputs must be an array');
  if (input !== null) checkRating(what, input);
  // why: shapes checked above; inner JSON fields are as the bot wrote them.
  return {
    conversationId: text(what, row, 'conversationId'),
    seq: integer(what, row, 'seq', 1),
    at: instant(what, row.at),
    actor,
    nodeId: text(what, row, 'nodeId'),
    ...(input ? { input: input as ChatHistoryTurn['input'] } : {}),
    ...(outputs ? { outputs: storedChatOutputs(outputs as unknown as ChatOutput[]) } : {}),
  };
}

/**
 * A row of the view `chatbot_conversations` as a signed-in visitor reads it (their own
 * conversations, `readChatConversations`): its id, first and latest turn times, the audience of
 * its latest turn, and its opening line (`opening`: the outputs of its first pick or typed text;
 * its first `text` or `userText` output is kept, its text read verbatim: `storedChatOutputs`).
 *
 * @param row - Report row (entity field names)
 * @returns The summary
 * @throws {Error} A malformed row
 */
export function parseChatConversationSummary(
  row: unknown
): ChatConversationSummary {
  const what = 'conversation summary';
  if (!isObject(row)) fail(what, 'not an object');
  const opening = row.opening ?? null;
  if (opening !== null && !Array.isArray(opening))
    fail(what, 'opening must be an array');
  // why: the shape of each output is checked below; inner fields are as the bot wrote them.
  const line =
    (opening as readonly unknown[] | null)?.find(
      (output): output is ChatOutput =>
        isObject(output) &&
        ((output.type === 'text' &&
          isObject(output.text) &&
          typeof output.text.key === 'string') ||
          (output.type === 'userText' && typeof output.value === 'string'))
    ) ?? null;
  return {
    conversationId: text(what, row, 'conversationId'),
    startedAt: instant(what, row.startedAt, 'startedAt'),
    lastAt: instant(what, row.lastAt, 'lastAt'),
    audience: optionalOf<ChatAudience>(what, row, 'audience', CHAT_AUDIENCES),
    opening: line && storedChatOutputs([line])[0]!,
  };
}
