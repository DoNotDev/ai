// packages/features/ai/src/chatbot/storage.ts

/**
 * @fileoverview Bot storage (CRUD only)
 * @description Every read and write of the bot's data, as CRUD calls on its entities
 * (`@donotdev/ai/entities`) through `getCrudService()`: no provider, no RPC, no SQL. The
 * database's row-level security (generated from the entities' access) decides who may do what:
 * admins read and write documents and releases, anyone appends turns (rate limited), admins read
 * turns, a signed-in visitor reads their own conversations (the view `chatbot_conversations`, a
 * report read) and turns. Reads are fresh (never the list cache: the admin must see what was just
 * published, the visitor what another device just said). Client side (the CRUD service), no
 * React.
 *
 * @version 0.2.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import {
  CHAT_AUDIENCES,
  CHAT_HISTORY_CONVERSATIONS_MAX,
  CHAT_KNOWLEDGE,
  createSchemas,
  DoNotDevError,
  ERROR_CODES,
  handleError,
  getProvider,
  viewSchema,
} from '@donotdev/core';
import type {
  ChatAudience,
  ChatConversationSummary,
  ChatKnowledgeEntry,
  ChatKnowledgeRefreshResult,
  ChatRelease,
  ChatStoredTurn,
  ChatTreeDocument,
  ChatTurnRow,
  dndevSchema,
  QueryOptions,
} from '@donotdev/core';
import { getCrudService } from '@donotdev/crud';

import {
  CHATBOT_COLLECTIONS,
  chatbotDocumentEntity,
  chatbotKnowledgeEntity,
  chatbotReleaseEntity,
  chatbotTurnEntity,
} from '../entities';
import { buildChatReleases, chatAudienceRule } from './audience';
import type { ChatHistoryTurn } from './history';
import {
  parseChatConversationSummary,
  parseChatHistoryTurn,
  parseChatStoredTurn,
  parseChatTreeDocument,
} from './stored';

/** Rows per admin read (the CRUD layer's maximum page). */
const PAGE = 1000;

/** A period holding more turns fails loud: a figure from a partial read would be wrong. */
export const CHAT_ADMIN_MAX_TURNS = 20_000;

const FRESH = { noCache: true } as const;

/** Background writes: the bot reports its own failures (logged), never a toast to the visitor. */
const QUIET = { showSuccessToast: false, showErrorToast: false } as const;

/** Status of the draft row (one per bot) and of the published rows (one per version). */
const DRAFT = 'draft';
const PUBLISHED = 'available';

const schemasOf = {
  documents: createSchemas(chatbotDocumentEntity),
  releases: createSchemas(chatbotReleaseEntity),
  turns: createSchemas(chatbotTurnEntity),
  knowledge: createSchemas(chatbotKnowledgeEntity),
};

/**
 * Read schema of the view `chatbot_conversations` (a report read: exactly these columns). Its
 * other columns (`tenant_id`, `created_by_id`, `acted`) are filters only.
 */
const conversationSchema = viewSchema(CHATBOT_COLLECTIONS.CONVERSATIONS, {
  conversationId: { type: 'text', visibility: 'user' },
  startedAt: { type: 'timestamp', visibility: 'user' },
  lastAt: { type: 'timestamp', visibility: 'user' },
  audience: { type: 'text', visibility: 'user' },
  opening: { type: 'array', visibility: 'user' },
});

/** A write schema typed for the CRUD writes (their rows are plain records). */
type RowSchema = dndevSchema<Record<string, unknown>>;
// why: entity schemas are built at runtime (`dndevSchema<unknown>`); the CRUD writes type their
// rows as records, and pick the entity's own schemas by collection anyway (CRUD create rules).
const rowSchema = (schema: dndevSchema<unknown>): RowSchema => schema as RowSchema;

/** A stored document row: its id and its parsed document. */
interface DocumentRow {
  id: string;
  document: ChatTreeDocument;
}

/** The bot's document row with this status (the latest version for `available`), or null. */
async function loadDocumentRow(
  bot: string,
  status: typeof DRAFT | typeof PUBLISHED
): Promise<DocumentRow | null> {
  const query: QueryOptions = {
    where: [
      { field: 'tenantId', operator: '==', value: bot },
      { field: 'status', operator: '==', value: status },
    ],
    orderBy: [{ field: 'version', direction: 'desc' }],
    limit: 1,
  };
  const { items } = await getCrudService().query<unknown>(
    CHATBOT_COLLECTIONS.DOCUMENTS,
    query,
    schemasOf.documents.get,
    FRESH
  );
  const row = items[0];
  if (row === undefined) return null;
  if (
    typeof row !== 'object' ||
    row === null ||
    !('id' in row) ||
    typeof row.id !== 'string' ||
    !('document' in row)
  ) {
    throw new Error(
      `${CHATBOT_COLLECTIONS.DOCUMENTS}: row without an id or a document`
    );
  }
  return { id: row.id, document: parseChatTreeDocument(row.document) };
}

/**
 * The bot's latest published document (admins), or null when none was published yet.
 *
 * @param bot - Bot id
 */
export async function loadPublishedChatDocument(
  bot: string
): Promise<ChatTreeDocument | null> {
  return (await loadDocumentRow(bot, PUBLISHED))?.document ?? null;
}

/**
 * The bot's draft (admins), or null when there is none.
 *
 * @param bot - Bot id
 */
export async function loadChatDraft(
  bot: string
): Promise<ChatTreeDocument | null> {
  return (await loadDocumentRow(bot, DRAFT))?.document ?? null;
}

/**
 * Saves the bot's draft (admins): updates the draft row, or creates it (one per bot).
 *
 * @param document - The draft (its `tenantId` is the bot)
 */
export async function saveChatDraft(document: ChatTreeDocument): Promise<void> {
  const crud = getCrudService();
  const existing = await loadDocumentRow(document.tenantId, DRAFT);
  const data = {
    tenantId: document.tenantId,
    version: document.version,
    document,
  };
  if (existing) {
    await crud.update(
      CHATBOT_COLLECTIONS.DOCUMENTS,
      existing.id,
      data,
      rowSchema(schemasOf.documents.draft),
      QUIET
    );
    return;
  }
  await crud.add(
    CHATBOT_COLLECTIONS.DOCUMENTS,
    { ...data, status: DRAFT },
    rowSchema(schemasOf.documents.draft),
    QUIET
  );
}

/** Ids of the bot's release rows of `version` or above (left by a publish that failed midway). */
async function orphanReleaseIds(bot: string, version: number): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: QueryOptions = {
      where: [
        { field: 'tenantId', operator: '==', value: bot },
        { field: 'version', operator: '>=', value: version },
      ],
      orderBy: [{ field: 'id', direction: 'asc' }],
      limit: PAGE,
      ...(cursor === null ? {} : { startAfter: cursor }),
    };
    const result = await getCrudService().query<unknown>(
      CHATBOT_COLLECTIONS.RELEASES,
      page,
      schemasOf.releases.get,
      FRESH
    );
    for (const row of result.items) {
      if (
        typeof row !== 'object' ||
        row === null ||
        !('id' in row) ||
        typeof row.id !== 'string'
      ) {
        throw new Error(`${CHATBOT_COLLECTIONS.RELEASES}: row without an id`);
      }
      ids.push(row.id);
    }
    if (!result.hasMore || !result.lastVisible) return ids;
    cursor = result.lastVisible;
  }
}

/**
 * A release as its entity row, with its level's rule copied in (`ruleRequired`, `ruleRole`,
 * `ruleTier`: the generated row-level security serves the row only to visitors who pass it).
 */
const releaseRow = (
  release: ChatRelease,
  document: ChatTreeDocument
): Record<string, unknown> => {
  const rule = chatAudienceRule(document.contract?.audiences, release.audience);
  return {
    tenantId: release.tenantId,
    version: release.version,
    audience: release.audience,
    ruleRequired: rule.required,
    ...(rule.role !== undefined ? { ruleRole: rule.role } : {}),
    ...(rule.tier !== undefined ? { ruleTier: rule.tier } : {}),
    language: release.language,
  namespace: release.namespace,
    tree: release.tree,
    messages: release.messages,
    contract: release.contract,
    ...(release.config ? { config: release.config } : {}),
  };
};

/**
 * Publishes a document as the next version (admins). Version N = latest published + 1. Writes,
 * in this order: every release row of N (one per used audience x language,
 * `buildChatReleases`, the level's rule copied in), after removing release rows of N or above
 * that a failed publish left; then the published document row N (last); then removes the draft.
 * Each visitor reads one release (the highest level they reach, their language, latest
 * version), so a publish that fails midway leaves every visitor on a
 * complete version (N for the rows written, N-1 for the others) and publishing again is safe: it
 * computes the same N, removes the partial rows and writes them all again.
 *
 * Two admins publishing at the same instant may both compute N (known risk, CHATBOT.md).
 *
 * @param document - The document (validated by `validateChatTreeDocument`, contract written in)
 * @returns The published document (version N)
 * @throws {ChatReleaseError} A cut is invalid (nothing written)
 * @throws {Error} A write failed (the rows written stay; publish again)
 */
export async function publishChatDocument(
  document: ChatTreeDocument
): Promise<ChatTreeDocument> {
  const bot = document.tenantId;
  const latest = await loadDocumentRow(bot, PUBLISHED);
  const version = (latest?.document.version ?? 0) + 1;
  const published: ChatTreeDocument = { ...document, version };
  const releases = buildChatReleases(published);
  const crud = getCrudService();

  const result = await crud.bulk(
    CHATBOT_COLLECTIONS.RELEASES,
    {
      inserts: releases.map((release) => releaseRow(release, published)),
      deletes: await orphanReleaseIds(bot, version),
    },
    { create: rowSchema(schemasOf.releases.create) },
    QUIET
  );
  if (result.failed.length > 0) {
    throw new Error(
      `Publish of "${bot}" v${version}: ${result.failed.length} release rows not written (${result.failed
        .map((failure) => failure.error)
        .join('; ')}); publish again`
    );
  }

  await crud.add(
    CHATBOT_COLLECTIONS.DOCUMENTS,
    { tenantId: bot, version, document: published, status: PUBLISHED },
    rowSchema(schemasOf.documents.create),
    QUIET
  );

  const draft = await loadDocumentRow(bot, DRAFT);
  if (draft) {
    try {
      await crud.delete(CHATBOT_COLLECTIONS.DOCUMENTS, draft.id, QUIET);
    } catch (error) {
      // The version is published; a draft left behind only reopens the same text in the editor.
      handleError(error, {
        userMessage: `Chatbot "${bot}": the draft was not removed after publishing v${version}`,
      });
    }
  }
  return published;
}

/**
 * The visitor's release query: the levels they reach, their language, newest versions first, at
 * most one row per level (a version has one row per level and language), so the latest version's
 * rows are all there; `pickChatRelease` keeps its highest level. RLS returns only the rows whose
 * rule the caller passes (admins read every row, hence the explicit filter). One stable object
 * per key.
 */
const releaseQueries = new Map<string, QueryOptions>();

/**
 * CRUD list query of the caller's releases (`useCrudList(chatbotReleaseEntity, …)`, browser
 * only); the release shown is `pickChatRelease` of its rows.
 *
 * @param bot - Bot id
 * @param language - The visitor's language
 * @param levels - The levels the visitor reaches (`chatVisitorAudiences`)
 * @returns Query options (same object for the same arguments)
 */
export function chatReleaseQuery(
  bot: string,
  language: string,
  levels: readonly ChatAudience[]
): QueryOptions {
  const key = [bot, language, ...levels].join('\n');
  const cached = releaseQueries.get(key);
  if (cached) return cached;
  const query: QueryOptions = {
    where: [
      { field: 'tenantId', operator: '==', value: bot },
      { field: 'language', operator: '==', value: language },
      { field: 'audience', operator: 'in', value: [...levels] },
    ],
    orderBy: [{ field: 'version', direction: 'desc' }],
    limit: CHAT_AUDIENCES.length,
  };
  releaseQueries.set(key, query);
  return query;
}

/** A turn as its entity row (unset optional fields left out). */
const turnRow = (turn: ChatTurnRow): Record<string, unknown> => {
  const row: Record<string, unknown> = {
    conversationId: turn.conversationId,
    tenantId: turn.tenantId,
    seq: turn.seq,
    at: turn.at,
    channel: turn.channel,
    actor: turn.actor,
    nodeId: turn.nodeId,
    level: turn.level,
    page: turn.page,
    language: turn.language,
  };
  const optional = {
    treeVersion: turn.treeVersion,
    input: turn.input,
    outputs: turn.outputs,
    cost: turn.cost,
    ended: turn.ended,
    audience: turn.audience,
    entry: turn.entry,
    device: turn.device,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) row[key] = value;
  }
  return row;
};

/** A turn already saved: the CRUD create's duplicate code (by code, never by message text). */
export const isChatTurnDuplicate = (error: unknown): boolean =>
  error instanceof DoNotDevError && error.code === ERROR_CODES.ALREADY_EXISTS;

/**
 * The visitor's own stored turn under a turn's key (conversation, seq), or null when none is
 * readable.
 */
async function readStoredTurn(
  turn: ChatTurnRow,
  userId: string
): Promise<ChatHistoryTurn | null> {
  const { items } = await getCrudService().query<unknown>(
    CHATBOT_COLLECTIONS.TURNS,
    {
      where: [
        { field: 'tenantId', operator: '==', value: turn.tenantId },
        { field: 'createdById', operator: '==', value: userId },
        { field: 'conversationId', operator: '==', value: turn.conversationId },
        { field: 'seq', operator: '==', value: turn.seq },
      ],
      limit: 1,
    },
    schemasOf.turns.get,
    FRESH
  );
  return items[0] === undefined ? null : parseChatHistoryTurn(items[0]);
}

/** True when a stored turn is this turn (actor, node, time): a retried batch's. */
const isSameTurn = (stored: ChatHistoryTurn, turn: ChatTurnRow): boolean =>
  stored.actor === turn.actor &&
  stored.nodeId === turn.nodeId &&
  stored.at === new Date(turn.at).toISOString();

/**
 * Saves turns (anyone, guests included: the entity allows guest creates, rate limited per
 * caller), one CRUD create each, in order. A turn whose key is already stored (the turn key's
 * unique index refuses it: `ERROR_CODES.ALREADY_EXISTS`) is read back for a signed-in visitor:
 * the same turn (actor, node, time) counts as saved, so a retried batch is idempotent; another
 * turn (another device of the account wrote that number first) rejects with
 * `ERROR_CODES.CONFLICT` (`isChatTurnConflict`). Nothing readable (a guest, `userId` null) counts
 * as saved. Rejects with the first other failure (`ERROR_CODES.RATE_LIMIT_EXCEEDED` over the
 * limit).
 *
 * @param batch - Turns of one conversation (`createChatTurnQueue` batches)
 * @param userId - The signed-in visitor's id, or null for a guest
 * @throws {DoNotDevError} `ERROR_CODES.CONFLICT` when another turn holds a turn's key
 */
export async function appendChatTurns(
  batch: readonly ChatTurnRow[],
  userId: string | null
): Promise<void> {
  const crud = getCrudService();
  for (const turn of batch) {
    try {
      await crud.add(
        CHATBOT_COLLECTIONS.TURNS,
        turnRow(turn),
        rowSchema(schemasOf.turns.create),
        QUIET
      );
    } catch (error) {
      if (!isChatTurnDuplicate(error)) throw error;
      if (userId === null) continue;
      const stored = await readStoredTurn(turn, userId);
      if (stored === null || isSameTurn(stored, turn)) continue;
      throw new DoNotDevError(
        `Chatbot turn ${turn.seq} of conversation ${turn.conversationId} is already another turn (another device)`,
        ERROR_CODES.CONFLICT
      );
    }
  }
}

/**
 * The bot's turns recorded at or after `since` (admins), oldest first (one row per
 * conversation and seq: the database's unique index on the turn key); with `conversationId`,
 * only that conversation's. Paged reads; fails loud on a malformed row or past
 * {@link CHAT_ADMIN_MAX_TURNS}.
 *
 * @param query - Bot, period start (ISO instant), optional conversation
 * @returns Turns, oldest first
 */
export async function readChatTurns(query: {
  bot: string;
  since: string;
  conversationId?: string;
}): Promise<ChatStoredTurn[]> {
  const where: NonNullable<QueryOptions['where']> = [
    { field: 'tenantId', operator: '==', value: query.bot },
    { field: 'at', operator: '>=', value: query.since },
    ...(query.conversationId === undefined
      ? []
      : [
          {
            field: 'conversationId',
            operator: '==' as const,
            value: query.conversationId,
          },
        ]),
  ];
  const turns: ChatStoredTurn[] = [];
  let cursor: string | null = null;
  for (;;) {
    // Paged by id (unique): a time cursor would skip rows sharing a timestamp.
    const page: QueryOptions = {
      where,
      orderBy: [{ field: 'id', direction: 'asc' }],
      limit: PAGE,
      ...(cursor === null ? {} : { startAfter: cursor }),
    };
    const result = await getCrudService().query<unknown>(
      CHATBOT_COLLECTIONS.TURNS,
      page,
      schemasOf.turns.get,
      FRESH
    );
    turns.push(...result.items.map(parseChatStoredTurn));
    if (turns.length > CHAT_ADMIN_MAX_TURNS) {
      throw new Error(
        `${CHATBOT_COLLECTIONS.TURNS}: more than ${CHAT_ADMIN_MAX_TURNS} rows in the period`
      );
    }
    if (!result.hasMore || !result.lastVisible) break;
    cursor = result.lastVisible;
  }
  return turns.sort(
    (a, b) =>
      a.at.localeCompare(b.at) ||
      a.conversationId.localeCompare(b.conversationId) ||
      a.seq - b.seq
  );
}

/**
 * The signed-in visitor's conversations with a bot, newest first (latest turn), at most
 * `CHAT_HISTORY_CONVERSATIONS_MAX` + 1 (the current one and the past ones History lists): rows of
 * the view `chatbot_conversations` (one per conversation, `security_invoker`: the turns' owner
 * rule applies; the `createdById` filter keeps an admin to their own too), read as a report
 * (never cached).
 *
 * @param bot - Bot id (`tenantId`)
 * @param userId - The signed-in visitor's id
 * @param options - `acted`: only conversations where the visitor picked or typed (History's list)
 * @returns Summaries, newest first
 * @throws {Error} A failed read or a malformed row
 */
export async function readChatConversations(
  bot: string,
  userId: string,
  options?: { acted?: boolean }
): Promise<ChatConversationSummary[]> {
  const crud = getCrudService();
  const query: QueryOptions = {
    where: [
      { field: 'tenantId', operator: '==', value: bot },
      { field: 'createdById', operator: '==', value: userId },
      ...(options?.acted
        ? [{ field: 'acted', operator: '==' as const, value: true }]
        : []),
    ],
    orderBy: [{ field: 'lastAt', direction: 'desc' }],
    limit: CHAT_HISTORY_CONVERSATIONS_MAX + 1,
  };
  const { items } = await crud.getQueryClient().fetchQuery({
    ...crud.getReportQueryOptions<unknown>(
      CHATBOT_COLLECTIONS.CONVERSATIONS,
      query,
      conversationSchema
    ),
    staleTime: 0,
    gcTime: 0,
  });
  return items.map(parseChatConversationSummary);
}

/**
 * One of the signed-in visitor's conversations: its turns, oldest first (`seq`), read under the
 * turns entity's owner rule (the fields marked `user`), paged, fresh.
 *
 * @param bot - Bot id (`tenantId`)
 * @param userId - The signed-in visitor's id
 * @param conversationId - The conversation
 * @returns Its turns, by `seq` (empty when none is the visitor's)
 * @throws {Error} A failed read or a malformed row
 */
export async function readChatConversation(
  bot: string,
  userId: string,
  conversationId: string
): Promise<ChatHistoryTurn[]> {
  const turns: ChatHistoryTurn[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: QueryOptions = {
      where: [
        { field: 'tenantId', operator: '==', value: bot },
        { field: 'createdById', operator: '==', value: userId },
        { field: 'conversationId', operator: '==', value: conversationId },
      ],
      orderBy: [{ field: 'id', direction: 'asc' }],
      limit: PAGE,
      ...(cursor === null ? {} : { startAfter: cursor }),
    };
    const result = await getCrudService().query<unknown>(
      CHATBOT_COLLECTIONS.TURNS,
      page,
      schemasOf.turns.get,
      FRESH
    );
    turns.push(...result.items.map(parseChatHistoryTurn));
    if (!result.hasMore || !result.lastVisible) break;
    cursor = result.lastVisible;
  }
  return turns.sort((a, b) => a.seq - b.seq);
}

/**
 * The bot's knowledge entries, every level and language (admins read every row), by language,
 * level and question. At most one page (`PAGE` rows).
 *
 * @param bot - The bot (tenant id)
 * @returns The entries
 * @throws {Error} The read fails, or the bot has more than one page of entries
 */
export async function readChatKnowledge(bot: string): Promise<ChatKnowledgeEntry[]> {
  const result = await getCrudService().query<unknown>(
    CHATBOT_COLLECTIONS.KNOWLEDGE,
    {
      where: [{ field: 'tenantId', operator: '==', value: bot }],
      orderBy: [{ field: 'id', direction: 'asc' }],
      limit: PAGE,
    },
    schemasOf.knowledge.get,
    FRESH
  );
  if (result.hasMore) {
    throw new Error(`${CHATBOT_COLLECTIONS.KNOWLEDGE}: more than ${PAGE} rows for bot "${bot}"`);
  }
  // Server-written rows, validated by the entity's read schema.
  return (result.items as ChatKnowledgeEntry[]).sort(
    (a, b) =>
      a.language.localeCompare(b.language) ||
      CHAT_AUDIENCES.indexOf(a.audience) - CHAT_AUDIENCES.indexOf(b.audience) ||
      a.question.localeCompare(b.question)
  );
}

/**
 * Runs the app's knowledge feeder (`CHAT_KNOWLEDGE.FEED_FUNCTION`, admins) through the app's
 * `callable` provider.
 *
 * @returns Rows written, unchanged, deleted
 */
export function refreshChatKnowledge(): Promise<ChatKnowledgeRefreshResult> {
  return getProvider('callable').call<Record<string, never>, ChatKnowledgeRefreshResult>(
    CHAT_KNOWLEDGE.FEED_FUNCTION,
    {}
  );
}
