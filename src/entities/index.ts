// packages/features/ai/src/entities/index.ts

/**
 * @fileoverview Chatbot entities (`@donotdev/ai/entities`)
 * @description The bot's storage as three plain framework entities (owner design 2026-11-30:
 * `@donotdev/ai` depends on the CRUD layer only). With `appConfig.ai.chatbot` set, `dn generate
 * sql` / `dn setup supabase` include them (`FRAMEWORK_ENTITY_FEATURES`, packages/tooling): the
 * tables, their CHECK constraints (from the field validation below), row-level security (access,
 * row audience) and the create rate limit. The app declares nothing. This module exports exactly
 * the bot's entities (plus non-entity constants). No SQL lives here; every read and write is a
 * CRUD call.
 *
 * - `chatbotDocumentEntity` (`chatbot_documents`): the draft (status `draft`, one per bot) and
 *   the published versions (status `available`, one row per version), admins only.
 * - `chatbotReleaseEntity` (`chatbot_releases`): one row per version x role x tier x language;
 *   anyone reads, row audience `{ role, tier }`: each visitor reads only their role's and tier's
 *   rows (admins read every row); admins write.
 * - `chatbotTurnEntity` (`chatbot_turns`): conversation turns; anyone (guests included) creates,
 *   rate limited per caller; admins read, update and delete.
 *
 * Server-safe: no React, no window.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_CHANNELS,
  CHAT_LEVELS,
  defineEntity,
} from '@donotdev/core';

/** Collections of the bot's entities. */
export const CHATBOT_COLLECTIONS = {
  DOCUMENTS: 'chatbot_documents',
  RELEASES: 'chatbot_releases',
  TURNS: 'chatbot_turns',
} as const;

/**
 * Create rate limit of `chatbot_turns`, per caller (signed-in login, else client IP): one count
 * per turn row. 100 turns a minute is far above a person's pace (a click makes two turns) and
 * stops a script from filling the table. Over the limit the CRUD create rejects with
 * `ERROR_CODES.RATE_LIMIT_EXCEEDED` and the turn queue drops the batch.
 */
export const CHATBOT_TURNS_RATE_LIMIT = { max: 100, windowSeconds: 60 } as const;

/** Longest bot id, node id, role and tier name stored. */
const NAME_MAX = 120;
/** Longest page path stored. */
const PAGE_MAX = 300;
/** Largest version, seq (9 digits). */
const COUNT_MAX = 999_999_999;
/** A conversation id: a UUID (the engine's `crypto.randomUUID()`). */
const UUID_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

/** i18n key of an entity field label (`ai` namespace). */
const label = (field: string) => `ai:chatbotEntities.fields.${field}`;

/** Select options of a field, labels in the `ai` namespace. */
const options = (field: string, values: readonly string[]) =>
  values.map((value) => ({
    value,
    label: `ai:chatbotEntities.options.${field}.${value}`,
  }));

/** Field written by the bot (never in a form), shown to `visibility`. */
const field = <
  T extends 'text' | 'number' | 'map' | 'array' | 'timestamp' | 'boolean',
>(
  name: string,
  type: T,
  visibility: 'admin' | 'guest',
  validation?: Record<string, unknown>
) => ({
  name,
  label: label(name),
  type,
  visibility,
  editable: false as const,
  ...(validation ? { validation } : {}),
});

/** Text of 1 to `max` characters. */
const name = (key: string, visibility: 'admin' | 'guest', required = true) =>
  field(key, 'text', visibility, {
    ...(required ? { required: true } : {}),
    minLength: 1,
    maxLength: NAME_MAX,
  });

/** Select written by the bot. */
const select = (
  key: string,
  values: readonly string[],
  visibility: 'admin' | 'guest',
  required = true
) => ({
  name: key,
  label: label(key),
  type: 'select' as const,
  visibility,
  editable: false as const,
  validation: { ...(required ? { required: true } : {}), options: options(key, values) },
});

// =============================================================================
// Documents
// =============================================================================

/**
 * A bot's document (`ChatTreeDocument`): its tree, texts in every language, settings and host
 * contract. `status` `draft`: the editor's work in progress (one per bot, replaced on every
 * save); `available`: a published version (versions 1, 2, 3… per bot, written last at publish).
 * Admins only.
 */
export const chatbotDocumentEntity = defineEntity({
  name: 'ChatbotDocument',
  collection: CHATBOT_COLLECTIONS.DOCUMENTS,
  fields: {
    tenantId: name('tenantId', 'admin'),
    version: field('version', 'number', 'admin', {
      required: true,
      min: 0,
      max: COUNT_MAX,
    }),
    document: field('document', 'map', 'admin', { required: true }),
  },
  access: { create: 'admin', read: 'admin', update: 'admin', delete: 'admin' },
});

// =============================================================================
// Releases
// =============================================================================

/**
 * One published version of a bot, cut for one role and tier, in one language (`ChatRelease`):
 * what a visitor downloads (in the browser, on mount). Row audience `{ role, tier }`: a visitor
 * reads only the rows of their own role and tier (generated row-level security; admins read
 * every row). Written by the editor at publish (admins).
 */
export const chatbotReleaseEntity = defineEntity({
  name: 'ChatbotRelease',
  collection: CHATBOT_COLLECTIONS.RELEASES,
  fields: {
    tenantId: name('tenantId', 'guest'),
    version: field('version', 'number', 'guest', {
      required: true,
      min: 1,
      max: COUNT_MAX,
    }),
    role: name('role', 'guest'),
    tier: name('tier', 'guest'),
    language: field('language', 'text', 'guest', {
      required: true,
      minLength: 2,
      maxLength: 35,
    }),
    namespace: name('namespace', 'guest'),
    tree: field('tree', 'map', 'guest', { required: true }),
    messages: field('messages', 'map', 'guest', { required: true }),
    contract: field('contract', 'map', 'guest', { required: true }),
    config: field('config', 'map', 'guest'),
  },
  access: {
    create: 'admin',
    read: 'guest',
    update: 'admin',
    delete: 'admin',
    rowAudience: { role: 'role', tier: 'tier' },
  },
});

// =============================================================================
// Turns
// =============================================================================

/** Turn values (core `CHAT_LEVELS`, `ChatActor`, `CHAT_CHANNELS`, `ChatEntry`, `ChatDevice`). */
const TURN_LEVELS = Object.values(CHAT_LEVELS);
const TURN_ACTORS = ['user', 'bot'] as const;
const TURN_CHANNELS = Object.values(CHAT_CHANNELS);
const TURN_ENTRIES = ['launcher', 'teaser', 'link'] as const;
const TURN_DEVICES = ['phone', 'desktop'] as const;

/**
 * One step of a conversation (`ChatTurnRow`): what the visitor clicked, typed or rated, or what
 * the bot answered, its level, node, cost and tree version, plus the page, language, role and
 * tier of the release, and how the chat was opened. Anyone creates (guests included, rate
 * limited per caller; the login is the session's, `createdById`); admins read, and the admin
 * statistics compute the conversations from the turns. The key of a turn is (conversationId,
 * seq), a database unique index (`uniqueKeys`, generated as `<table>_<columns>_unique`): a
 * retried batch's duplicate is refused (`already-exists`) and counts as saved.
 */
export const chatbotTurnEntity = defineEntity({
  name: 'ChatbotTurn',
  collection: CHATBOT_COLLECTIONS.TURNS,
  defaultSort: { field: 'at', direction: 'desc' },
  listFields: ['at', 'actor', 'level', 'nodeId'],
  fields: {
    tenantId: name('tenantId', 'admin'),
    conversationId: field('conversationId', 'text', 'admin', {
      required: true,
      pattern: UUID_PATTERN,
    }),
    treeVersion: field('treeVersion', 'number', 'admin', {
      min: 0,
      max: COUNT_MAX,
    }),
    seq: field('seq', 'number', 'admin', {
      required: true,
      min: 1,
      max: COUNT_MAX,
    }),
    at: field('at', 'timestamp', 'admin', { required: true }),
    channel: select('channel', TURN_CHANNELS, 'admin'),
    actor: select('actor', TURN_ACTORS, 'admin'),
    nodeId: name('nodeId', 'admin'),
    level: select('level', TURN_LEVELS, 'admin'),
    input: field('input', 'map', 'admin'),
    outputs: field('outputs', 'array', 'admin'),
    cost: field('cost', 'map', 'admin'),
    ended: field('ended', 'boolean', 'admin'),
    page: field('page', 'text', 'admin', { maxLength: PAGE_MAX }),
    language: field('language', 'text', 'admin', {
      minLength: 2,
      maxLength: 35,
    }),
    role: name('role', 'admin', false),
    tier: name('tier', 'admin', false),
    entry: select('entry', TURN_ENTRIES, 'admin', false),
    device: select('device', TURN_DEVICES, 'admin', false),
  },
  uniqueKeys: [{ fields: ['conversationId', 'seq'], findOrCreate: true }],
  access: { create: 'guest', read: 'admin', update: 'admin', delete: 'admin' },
  rateLimit: { create: CHATBOT_TURNS_RATE_LIMIT },
});

/** The bot's three entities, in creation order (documents, releases, turns). */
export const chatbotEntities = [
  chatbotDocumentEntity,
  chatbotReleaseEntity,
  chatbotTurnEntity,
] as const;
