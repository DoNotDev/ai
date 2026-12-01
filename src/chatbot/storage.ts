// packages/features/ai/src/chatbot/storage.ts

/**
 * @fileoverview Bot storage (CRUD only)
 * @description Every read and write of the bot's data, as CRUD calls on its entities
 * (`@donotdev/ai/entities`) through `getCrudService()`: no provider, no RPC, no SQL. The
 * database's row-level security (generated from the entities' access) decides who may do what:
 * admins read and write documents and releases, anyone appends turns (rate limited), admins read
 * turns. Admin reads are fresh (never the list cache: the admin must see what was just
 * published). Client side (the CRUD service), no React.
 *
 * @version 0.1.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import {
  createSchemas,
  DoNotDevError,
  ERROR_CODES,
  handleError,
} from '@donotdev/core';
import type {
  ChatAudience,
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
  chatbotReleaseEntity,
  chatbotTurnEntity,
} from '../entities';
import { buildChatReleases } from './audience';
import { parseChatStoredTurn, parseChatTreeDocument } from './stored';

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
};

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

/** A release as its entity row. */
const releaseRow = (release: ChatRelease): Record<string, unknown> => ({
  tenantId: release.tenantId,
  version: release.version,
  role: release.role,
  tier: release.tier,
  language: release.language,
  namespace: release.namespace,
  tree: release.tree,
  messages: release.messages,
  contract: release.contract,
  ...(release.config ? { config: release.config } : {}),
});

/**
 * Publishes a document as the next version (admins). Version N = latest published + 1. Writes,
 * in this order: every release row of N (one per role x tier x language, `buildChatReleases`),
 * after removing release rows of N or above that a failed publish left; then the published
 * document row N (last); then removes the draft. Each visitor reads one release row (their role,
 * tier, language, latest version), so a publish that fails midway leaves every visitor on a
 * complete version (N for the rows written, N-1 for the others) and publishing again is safe: it
 * computes the same N, removes the partial rows and writes them all again.
 *
 * Two admins publishing at the same instant may both compute N (known risk, CHATBOT.md).
 *
 * @param document - The document (validated by `validateChatTreeDocument`, contract written in)
 * @param audiences - Audiences, default every role x tier (`chatbotAudiences`)
 * @returns The published document (version N)
 * @throws {ChatReleaseError} A cut is invalid (nothing written)
 * @throws {Error} A write failed (the rows written stay; publish again)
 */
export async function publishChatDocument(
  document: ChatTreeDocument,
  audiences?: readonly ChatAudience[]
): Promise<ChatTreeDocument> {
  const bot = document.tenantId;
  const latest = await loadDocumentRow(bot, PUBLISHED);
  const version = (latest?.document.version ?? 0) + 1;
  const published: ChatTreeDocument = { ...document, version };
  const releases = buildChatReleases(published, audiences);
  const crud = getCrudService();

  const result = await crud.bulk(
    CHATBOT_COLLECTIONS.RELEASES,
    {
      inserts: releases.map(releaseRow),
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
 * The visitor's release query: their role, tier and language, latest version, one row. RLS
 * returns only the caller's role and tier rows (admins read every row, hence the explicit
 * filter). One stable object per key.
 */
const releaseQueries = new Map<string, QueryOptions>();

/**
 * CRUD list query of the caller's release (`useCrudList(chatbotReleaseEntity, …)`, browser only).
 *
 * @param bot - Bot id
 * @param language - The visitor's language
 * @param audience - The visitor's role and tier
 * @returns Query options (same object for the same arguments)
 */
export function chatReleaseQuery(
  bot: string,
  language: string,
  audience: ChatAudience
): QueryOptions {
  const key = [bot, language, audience.role, audience.tier].join('\n');
  const cached = releaseQueries.get(key);
  if (cached) return cached;
  const query: QueryOptions = {
    where: [
      { field: 'tenantId', operator: '==', value: bot },
      { field: 'language', operator: '==', value: language },
      { field: 'role', operator: '==', value: audience.role },
      { field: 'tier', operator: '==', value: audience.tier },
    ],
    orderBy: [{ field: 'version', direction: 'desc' }],
    limit: 1,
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
    role: turn.role,
    tier: turn.tier,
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
 * Saves turns (anyone, guests included: the entity allows guest creates, rate limited per
 * caller), one CRUD create each, in order. A turn already saved (the turn key's unique index
 * refuses it: `ERROR_CODES.ALREADY_EXISTS`) counts as saved: a retried batch is idempotent.
 * Rejects with the first other failure (`ERROR_CODES.RATE_LIMIT_EXCEEDED` over the limit).
 *
 * @param batch - Turns of one conversation (`createChatTurnQueue` batches)
 */
export async function appendChatTurns(
  batch: readonly ChatTurnRow[]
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
