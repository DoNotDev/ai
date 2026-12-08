// packages/features/ai/src/entities/index.ts

/**
 * @fileoverview Chatbot entities (`@donotdev/ai/entities`)
 * @description The bot's storage as four plain framework entities (owner design 2026-11-30:
 * `@donotdev/ai` depends on the CRUD layer only). With `appConfig.ai.chatbot` set, `dn generate
 * sql` / `dn setup supabase` include them (`FRAMEWORK_ENTITY_FEATURES`, packages/tooling): the
 * tables, their CHECK constraints (from the field validation below), row-level security (access,
 * row access rule) and the create rate limit. The app declares nothing. This module exports exactly
 * the bot's entities (plus non-entity constants). Every read and write is a CRUD call; the only
 * SQL here is the turns entity's own (`sql`: account deletion cuts the turns' link to the person,
 * the visitor's conversations view, the sign-in claim function).
 *
 * - `chatbotDocumentEntity` (`chatbot_documents`): the draft (status `draft`, one per bot) and
 *   the published versions (status `available`, one row per version), admins only.
 * - `chatbotReleaseEntity` (`chatbot_releases`): one row per version x used audience x
 *   language, the audience's page-access rule copied in; anyone reads, row access rule
 *   `{ required, role, tier }`: a visitor reads only the rows whose rule they pass (admins read
 *   every row); admins write.
 * - `chatbotTurnEntity` (`chatbot_turns`): conversation turns; anyone (guests included) creates,
 *   rate limited per caller; admins read, update and delete (turns are kept: evidence and
 *   research); a signed-in visitor reads their own, and their conversations' summaries (the
 *   view `chatbot_conversations`). Deleting an account keeps its turns and empties their
 *   `created_by_id`; signing in makes the guest conversation open in the tab the account's
 *   (`chatbot_claim_conversation`, through the claim function).
 * - `chatbotKnowledgeEntity` (`chatbot_knowledge`): the bot's knowledge base (FAQ entries per
 *   language and level, the level's rule copied in like releases); anyone reads the rows whose
 *   rule they pass (admins every row); only the server's feeders write (service role).
 *
 * Server-safe: no React, no window.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_AUDIENCES,
  CHAT_CHANNELS,
  CHAT_CLAIM,
  CHAT_KNOWLEDGE,
  CHAT_KNOWLEDGE_KINDS,
  CHAT_LEVELS,
  CHAT_RELEASES_TABLE,
  defineEntity,
} from '@donotdev/core';

/**
 * Collections of the bot's entities, and the view on the turns (`CONVERSATIONS`, created by the
 * turns entity's `sql`: read as a report, never written).
 */
export const CHATBOT_COLLECTIONS = {
  DOCUMENTS: 'chatbot_documents',
  RELEASES: CHAT_RELEASES_TABLE,
  TURNS: 'chatbot_turns',
  CONVERSATIONS: 'chatbot_conversations',
  KNOWLEDGE: CHAT_KNOWLEDGE.TABLE,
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
  visibility: 'admin' | 'user' | 'guest',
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
const name = (key: string, visibility: 'admin' | 'user' | 'guest', required = true) =>
  field(key, 'text', visibility, {
    ...(required ? { required: true } : {}),
    minLength: 1,
    maxLength: NAME_MAX,
  });

/** Select written by the bot. */
const select = (
  key: string,
  values: readonly string[],
  visibility: 'admin' | 'user' | 'guest',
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
 * One published version of a bot, cut for one audience, in one language (`ChatRelease`):
 * what a visitor downloads (in the browser, on mount). `audience` is the cut's audience (the visitor's query
 * filters on it); `ruleRequired`, `ruleRole`, `ruleTier` are the audience's page-access rule copied
 * at publish (`public`: `ruleRequired` false, no role, no tier). Row access rule: a visitor reads
 * only the rows whose rule they pass, the check of `can.navigate` (generated row-level security;
 * admins read every row; a row without a rule, `ruleRequired` empty, only admins). Written by the
 * editor at publish (admins). Columns of an earlier model (`role`, `tier`) stay in the database,
 * unused.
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
    audience: select('audience', CHAT_AUDIENCES, 'guest'),
    ruleRequired: field('ruleRequired', 'boolean', 'admin', { required: true }),
    ruleRole: name('ruleRole', 'admin', false),
    ruleTier: name('ruleTier', 'admin', false),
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
    rowAuth: { required: 'ruleRequired', role: 'ruleRole', tier: 'ruleTier' },
  },
});

// =============================================================================
// Knowledge
// =============================================================================

/**
 * The bot's knowledge base (`ChatKnowledgeEntry`, owner 2026-12-08): one row per bot x language
 * x level x key, the level's rule copied in (`chatAudienceRule`): a caller reads only the levels
 * they reach (row access rule, like releases), admins every row. The `faq` function reads the
 * caller's rows with the caller's own client. Written only by the server's feeders (service role:
 * `createChatKnowledgeFunction`, `createChatCrawlFunction`); the CRUD write access is `super`, the
 * highest role (the framework has no server-only access level).
 */
export const chatbotKnowledgeEntity = defineEntity({
  name: 'ChatbotKnowledge',
  collection: CHATBOT_COLLECTIONS.KNOWLEDGE,
  fields: {
    tenantId: name('tenantId', 'guest'),
    language: field('language', 'text', 'guest', {
      required: true,
      minLength: 2,
      maxLength: 35,
    }),
    audience: select('audience', CHAT_AUDIENCES, 'guest'),
    ruleRequired: field('ruleRequired', 'boolean', 'admin', { required: true }),
    ruleRole: name('ruleRole', 'admin', false),
    ruleTier: name('ruleTier', 'admin', false),
    kind: select('kind', CHAT_KNOWLEDGE_KINDS, 'guest'),
    key: field('key', 'text', 'guest', {
      required: true,
      minLength: 1,
      maxLength: CHAT_KNOWLEDGE.KEY_MAX,
    }),
    question: field('question', 'text', 'guest', {
      required: true,
      minLength: 1,
      maxLength: CHAT_KNOWLEDGE.QUESTION_MAX,
    }),
    answer: field('answer', 'text', 'guest', {
      required: true,
      minLength: 1,
      maxLength: CHAT_KNOWLEDGE.ANSWER_MAX,
    }),
    source: field('source', 'text', 'admin', {
      required: true,
      minLength: 1,
      maxLength: CHAT_KNOWLEDGE.SOURCE_MAX,
    }),
    hash: field('hash', 'text', 'admin', { required: true, minLength: 64, maxLength: 64 }),
    fetchedAt: field('fetchedAt', 'timestamp', 'admin', { required: true }),
  },
  uniqueKeys: [{ fields: ['tenantId', 'language', 'audience', 'key'] }],
  access: {
    create: 'super',
    read: 'guest',
    update: 'super',
    delete: 'super',
    rowAuth: { required: 'ruleRequired', role: 'ruleRole', tier: 'ruleTier' },
  },
});

// =============================================================================
// Turns
// =============================================================================

/** Turn values (core `CHAT_LEVELS`, `ChatActor`, `CHAT_CHANNELS`, `ChatEntry`, `ChatDevice`; audience: `CHAT_AUDIENCES`). */
const TURN_LEVELS = Object.values(CHAT_LEVELS);
const TURN_ACTORS = ['user', 'bot'] as const;
const TURN_CHANNELS = Object.values(CHAT_CHANNELS);
const TURN_ENTRIES = ['launcher', 'teaser', 'link'] as const;
const TURN_DEVICES = ['phone', 'desktop'] as const;

/**
 * SQL of `chatbot_turns` beyond its access (`Entity.sql`, re-runnable, after the table and its
 * policies):
 *
 * - **Account deletion.** `created_by_id` references `auth.users(id)` with `ON DELETE SET NULL`
 *   (`chatbot_turns_created_by_id_fkey`), so any account deletion (the framework's
 *   `deleteAccount`, the Supabase dashboard) keeps the person's turns and cuts their link to
 *   them. Added once (checked in `pg_constraint`), `NOT VALID`: turns of accounts deleted before
 *   it do not block it (they keep their dangling id); every new and updated row is checked. The
 *   database runs the set null as the table's owner, a trusted role for the audit trigger
 *   (`auditFieldsFunctionSql`): the emptied `created_by_id` is kept, not restored.
 * - **The visitor's reads.** Index `chatbot_turns_owner_idx` (account, bot, conversation; rows
 *   with an account only) under both reads of a signed-in visitor: their conversations and one
 *   conversation's turns.
 * - **Conversations view** (`chatbot_conversations`): one row per conversation (`conversation_id`,
 *   `tenant_id`, `created_by_id`, `started_at`, `last_at`, `audience` of its last turn, `opening`:
 *   the outputs of its first pick or typed text, `acted`: it has one). `security_invoker`: the
 *   turns' row-level security applies (a visitor sees their own conversations); select for
 *   `authenticated` only.
 * - **Sign-in claim** (`chatbot_claim_conversation(conversation, user)`): makes a guest
 *   conversation the account's. `SECURITY DEFINER` with an empty `search_path`, executable by
 *   `service_role` only (the claim function passes the account it verified). Refuses a missing
 *   account, returns false (nothing changed) when one of the conversation's turns belongs to
 *   another account, else sets `created_by_id` on its guest turns (no account, audience
 *   `public`) and returns true. Its rows are locked first: two claims never interleave. It runs
 *   as its owner, a trusted role for the audit trigger: the new `created_by_id` is kept.
 */
const TURNS_SQL = `
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = '${CHATBOT_COLLECTIONS.TURNS}_created_by_id_fkey'
      AND conrelid = '"${CHATBOT_COLLECTIONS.TURNS}"'::regclass
  ) THEN
    ALTER TABLE "${CHATBOT_COLLECTIONS.TURNS}"
      ADD CONSTRAINT "${CHATBOT_COLLECTIONS.TURNS}_created_by_id_fkey"
      FOREIGN KEY (created_by_id) REFERENCES auth.users (id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ${CHATBOT_COLLECTIONS.TURNS}_owner_idx
  ON public."${CHATBOT_COLLECTIONS.TURNS}" (created_by_id, tenant_id, conversation_id)
  WHERE created_by_id IS NOT NULL;

CREATE OR REPLACE VIEW public."${CHATBOT_COLLECTIONS.CONVERSATIONS}" WITH (security_invoker = true) AS
SELECT
  c.conversation_id,
  c.tenant_id,
  c.created_by_id,
  c.started_at,
  c.last_at,
  c.audience,
  c.opening,
  c.opening IS NOT NULL AS acted
FROM (
  SELECT
    t.conversation_id,
    t.tenant_id,
    t.created_by_id,
    min(t.at) AS started_at,
    max(t.at) AS last_at,
    (array_agg(t.audience ORDER BY t.seq DESC))[1] AS audience,
    (array_agg(t.outputs ORDER BY t.seq) FILTER (
      WHERE t.actor = 'user' AND (t.input ? 'choiceId' OR t.input ? 'text')
    ))[1] AS opening
  FROM public."${CHATBOT_COLLECTIONS.TURNS}" t
  GROUP BY t.conversation_id, t.tenant_id, t.created_by_id
) c;

REVOKE ALL ON public."${CHATBOT_COLLECTIONS.CONVERSATIONS}" FROM PUBLIC, anon;
GRANT SELECT ON public."${CHATBOT_COLLECTIONS.CONVERSATIONS}" TO authenticated;

CREATE OR REPLACE FUNCTION public.${CHAT_CLAIM.SQL_FUNCTION}(p_conversation_id text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION '${CHAT_CLAIM.SQL_FUNCTION}: no account' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public."${CHATBOT_COLLECTIONS.TURNS}" WHERE conversation_id = p_conversation_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public."${CHATBOT_COLLECTIONS.TURNS}"
    WHERE conversation_id = p_conversation_id
      AND created_by_id IS NOT NULL
      AND created_by_id <> p_user_id
  ) THEN
    RETURN false;
  END IF;
  UPDATE public."${CHATBOT_COLLECTIONS.TURNS}" SET created_by_id = p_user_id
  WHERE conversation_id = p_conversation_id
    AND created_by_id IS NULL
    AND audience = 'public';
  RETURN true;
END;
$fn$;

REVOKE ALL ON FUNCTION public.${CHAT_CLAIM.SQL_FUNCTION}(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.${CHAT_CLAIM.SQL_FUNCTION}(text, uuid) TO service_role;
`;

/**
 * A turn field: written once by the bot when it creates the turn (guests included), never
 * changed afterwards (`editable: 'create-only'`: the generated editable guard refuses a
 * change below admin; `editable: false` would refuse the guest's insert).
 */
const turn = <F extends object>(f: F) => ({ ...f, editable: 'create-only' as const });

/**
 * One step of a conversation (`ChatTurnRow`): what the visitor clicked, typed or rated, or what
 * the bot answered, its level, node, cost and tree version, plus the page, language and audience
 * of the release, and how the chat was opened. Anyone creates (guests included, rate
 * limited per caller; the login is the session's, `createdById`); admins read every row, and
 * the admin statistics compute the conversations from the turns. A signed-in visitor reads the
 * rows they created (`ownership`, the database's owner read): their conversations, from the
 * fields marked `user` (tenant, conversation, seq, time, actor, node, input, outputs, version,
 * language); the rest stays for admins. Only admins delete turns: a visitor cannot erase what
 * they wrote (evidence of abuse; turns are kept for research). Deleting an account keeps its
 * turns and empties `created_by_id` (`sql`: foreign key to `auth.users`, on delete set null): a
 * turn with no `createdById` and audience `customer`, `pro` or `staff` is a since-deleted
 * account's; with `public`, a guest's (or a since-deleted account's that was on the public
 * release). Text the visitor typed (`input.text`) may still identify them. The key of a turn is (conversationId,
 * seq), a database unique index (`uniqueKeys`, generated as `<table>_<columns>_unique`): a
 * duplicate is refused (`already-exists`); the bot reads the stored turn back to tell a retried
 * batch's (saved) from another device's (a conflict). `sql`: the account-deletion key, the
 * owner index, the conversations view and the sign-in claim function (see `TURNS_SQL`). Columns of an
 * earlier model (`role`, `tier`) stay in the database, unread and unwritten.
 */
export const chatbotTurnEntity = defineEntity({
  name: 'ChatbotTurn',
  collection: CHATBOT_COLLECTIONS.TURNS,
  defaultSort: { field: 'at', direction: 'desc' },
  listFields: ['at', 'actor', 'level', 'nodeId'],
  ownership: { ownerFields: ['createdById'] },
  fields: {
    tenantId: turn(name('tenantId', 'user')),
    conversationId: turn(field('conversationId', 'text', 'user', {
      required: true,
      pattern: UUID_PATTERN,
    })),
    treeVersion: turn(field('treeVersion', 'number', 'user', {
      min: 0,
      max: COUNT_MAX,
    })),
    seq: turn(field('seq', 'number', 'user', {
      required: true,
      min: 1,
      max: COUNT_MAX,
    })),
    at: turn(field('at', 'timestamp', 'user', { required: true })),
    channel: turn(select('channel', TURN_CHANNELS, 'admin')),
    actor: turn(select('actor', TURN_ACTORS, 'user')),
    nodeId: turn(name('nodeId', 'user')),
    level: turn(select('level', TURN_LEVELS, 'admin')),
    input: turn(field('input', 'map', 'user')),
    outputs: turn(field('outputs', 'array', 'user')),
    cost: turn(field('cost', 'map', 'admin')),
    ended: turn(field('ended', 'boolean', 'admin')),
    page: turn(field('page', 'text', 'admin', { maxLength: PAGE_MAX })),
    language: turn(field('language', 'text', 'user', {
      minLength: 2,
      maxLength: 35,
    })),
    audience: turn(select('audience', CHAT_AUDIENCES, 'admin', false)),
    entry: turn(select('entry', TURN_ENTRIES, 'admin', false)),
    device: turn(select('device', TURN_DEVICES, 'admin', false)),
  },
  uniqueKeys: [{ fields: ['conversationId', 'seq'], findOrCreate: true }],
  access: { create: 'guest', read: 'admin', update: 'admin', delete: 'admin' },
  rateLimit: { create: CHATBOT_TURNS_RATE_LIMIT },
  sql: TURNS_SQL,
});

/** The bot's entities, in creation order (documents, releases, knowledge, turns). */
export const chatbotEntities = [
  chatbotDocumentEntity,
  chatbotReleaseEntity,
  chatbotKnowledgeEntity,
  chatbotTurnEntity,
] as const;
