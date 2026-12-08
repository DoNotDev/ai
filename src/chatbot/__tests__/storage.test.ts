// packages/features/ai/src/chatbot/__tests__/storage.test.ts
// The bot's storage as CRUD calls: draft save, publish (version N = latest + 1, release rows of
// every used audience x language first, partial rows of a failed publish removed, the version row
// last, then the draft), the visitor's release query, turn appends (duplicate = saved, any other
// failure rejects: the rate limit by code; a signed-in visitor's refused duplicate is read back:
// the same turn is saved, another one a conflict), the admin's turn read, and a signed-in
// visitor's conversations (the view, a report read) and one conversation's turns.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DoNotDevError, ERROR_CODES } from '@donotdev/core';
import type {
  ChatHostContract,
  ChatTreeDocument,
  ChatTurnRow,
  QueryOptions,
} from '@donotdev/core';

type Row = Record<string, unknown>;

const mem = vi.hoisted(() => ({
  calls: [] as string[],
  tables: {} as Record<string, Record<string, unknown>[]>,
  addFailures: [] as unknown[],
  bulkFailed: [] as { op: string; error: string }[],
  nextId: 1,
  /** Report reads: view → options and schema columns asked. */
  reports: [] as { view: string; options: QueryOptions; columns: string[]; fetch: Record<string, unknown> }[],
}));

/** A fake CRUD service over in-memory tables (where `==` / `>=`, order by version desc). */
vi.mock('@donotdev/crud', () => {
  const matches = (row: Row, options: QueryOptions) =>
    (options.where ?? []).every((clause) => {
      const value = row[clause.field];
      if (clause.operator === '==') return value === clause.value;
      if (clause.operator === '>=')
        return (value as number | string) >= (clause.value as number | string);
      return false;
    });
  const service = {
    getReportQueryOptions: (view: string, options: QueryOptions, schema: { entries: Record<string, unknown> }) => ({
      queryKey: ['report', view, '', JSON.stringify(options)],
      queryFn: async () => {
        mem.reports.push({ view, options, columns: Object.keys(schema.entries).sort(), fetch: {} });
        let items = (mem.tables[view] ?? []).filter((row) => matches(row, options));
        if (options.limit) items = items.slice(0, options.limit);
        return { items, hasMore: false, lastVisible: null };
      },
    }),
    getQueryClient: () => ({
      fetchQuery: async (query: { queryFn: () => Promise<unknown>; staleTime?: number; gcTime?: number }) => {
        const result = await query.queryFn();
        const last = mem.reports.at(-1);
        if (last) last.fetch = { staleTime: query.staleTime, gcTime: query.gcTime };
        return result;
      },
    }),
    query: async (collection: string, options: QueryOptions) => {
      mem.calls.push(`query ${collection}`);
      let items = (mem.tables[collection] ?? []).filter((row) => matches(row, options));
      if (options.orderBy?.[0]?.field === 'version') {
        items = [...items].sort((a, b) => (b.version as number) - (a.version as number));
      }
      if (options.limit) items = items.slice(0, options.limit);
      return { items, hasMore: false, lastVisible: null };
    },
    add: async (collection: string, data: Row) => {
      const failure = mem.addFailures.shift();
      if (failure) throw failure;
      const id = `id${mem.nextId++}`;
      mem.calls.push(`add ${collection}${data.status ? ` ${String(data.status)}` : ''}`);
      (mem.tables[collection] ??= []).push({ status: 'available', ...data, id });
      return id;
    },
    update: async (collection: string, id: string, patch: Row) => {
      mem.calls.push(`update ${collection}`);
      const row = (mem.tables[collection] ?? []).find((r) => r.id === id);
      if (row) Object.assign(row, patch);
      return row;
    },
    delete: async (collection: string, id: string) => {
      mem.calls.push(`delete ${collection}`);
      mem.tables[collection] = (mem.tables[collection] ?? []).filter((r) => r.id !== id);
    },
    bulk: async (
      collection: string,
      ops: { inserts?: Row[]; deletes?: string[] }
    ) => {
      mem.calls.push(
        `bulk ${collection} +${ops.inserts?.length ?? 0} -${ops.deletes?.length ?? 0}`
      );
      const failed = mem.bulkFailed;
      if (failed.length > 0) return { insertedIds: [], updatedIds: [], deletedIds: [], failed };
      mem.tables[collection] = (mem.tables[collection] ?? []).filter(
        (r) => !(ops.deletes ?? []).includes(r.id as string)
      );
      for (const row of ops.inserts ?? []) {
        mem.tables[collection].push({ status: 'available', ...row, id: `id${mem.nextId++}` });
      }
      return { insertedIds: [], updatedIds: [], deletedIds: ops.deletes ?? [], failed: [] };
    },
  };
  return { getCrudService: () => service };
});

import {
  appendChatTurns,
  chatReleaseQuery,
  loadChatDraft,
  publishChatDocument,
  readChatConversation,
  readChatConversations,
  readChatTurns,
  saveChatDraft,
} from '../storage';
import { isChatTurnConflict } from '../turnQueue';

const contract: ChatHostContract = {
  facts: [],
  params: [],
  actions: [{ name: 'contactUs', handoff: true }],
  lookups: [],
  cards: [],
  audiences: { customer: { required: true }, pro: { tier: 'pro' } },
};

const document: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 0,
  tree: {
    version: 1,
    welcome: { public: 'hi', pro: 'pro' },
    nodes: {
      hi: { kind: 'message', text: { key: 'hi' } },
      pro: { kind: 'message', text: { key: 'pro' } },
    },
    // Typing for everyone: no step is a dead end (`deadEnd`).
    freeText: { when: { all: [] } },
    scope: [{ key: 'scope' }],
  },
  messages: {
    en: { hi: 'Hi', pro: 'Hi pro', scope: 'Follow your orders' },
    fr: { hi: 'Salut', pro: 'Salut pro', scope: 'Suivre vos commandes' },
  },
  contract,
};

beforeEach(() => {
  mem.calls = [];
  mem.tables = {};
  mem.addFailures = [];
  mem.bulkFailed = [];
  mem.nextId = 1;
});

describe('draft', () => {
  it('creates the draft row once, then updates it', async () => {
    await saveChatDraft(document);
    await saveChatDraft({ ...document, messages: { en: { hi: 'Hello', pro: 'Hi pro' } } });
    expect(mem.tables.chatbot_documents).toHaveLength(1);
    expect(mem.calls.filter((c) => !c.startsWith('query'))).toEqual([
      'add chatbot_documents draft',
      'update chatbot_documents',
    ]);
    expect((await loadChatDraft('shop'))?.messages.en?.hi).toBe('Hello');
  });
});

describe('publish', () => {
  it('version N = latest + 1: release rows first, the version row last, then the draft removed', async () => {
    await saveChatDraft(document);
    mem.tables.chatbot_documents?.push({
      id: 'v3',
      status: 'available',
      tenantId: 'shop',
      version: 3,
      document: { ...document, version: 3 },
    });
    mem.calls = [];
    const published = await publishChatDocument(document);
    expect(published.version).toBe(4);
    expect(mem.calls.filter((c) => !c.startsWith('query'))).toEqual([
      'bulk chatbot_releases +6 -0',
      'add chatbot_documents available',
      'delete chatbot_documents',
    ]);
    const releases = mem.tables.chatbot_releases ?? [];
    expect(releases.map((r) => `${String(r.audience)}:${String(r.language)}:v${String(r.version)}`)).toEqual([
      'public:en:v4',
      'public:fr:v4',
      'customer:en:v4',
      'customer:fr:v4',
      'pro:en:v4',
      'pro:fr:v4',
    ]);
    // Each release is its audience's cut: the public never receives the pro start.
    const publicTree = releases[0]?.tree as ChatTreeDocument['tree'];
    expect(Object.keys(publicTree.nodes)).toEqual(['hi']);
    expect(mem.tables.chatbot_documents?.filter((r) => r.status === 'draft')).toEqual([]);
  });

  it('a failed publish writes no version row; publishing again removes its partial rows', async () => {
    mem.bulkFailed = [{ op: 'insert', error: 'network' }];
    await expect(publishChatDocument(document)).rejects.toThrow(/release rows not written/);
    expect(mem.tables.chatbot_documents ?? []).toEqual([]);

    // A partial row of version 1 left behind by an interrupted publish.
    mem.bulkFailed = [];
    mem.tables.chatbot_releases = [
      { id: 'partial', status: 'available', tenantId: 'shop', version: 1, audience: 'public', language: 'en' },
    ];
    mem.calls = [];
    const published = await publishChatDocument(document);
    expect(published.version).toBe(1);
    expect(mem.calls).toContain('bulk chatbot_releases +6 -1');
    expect(mem.tables.chatbot_releases?.map((r) => r.id)).not.toContain('partial');
    expect(mem.tables.chatbot_releases).toHaveLength(6);
  });
});

describe('release query', () => {
  it('the visitor audiences and language, latest version, one row; same object for the same key', () => {
    const query = chatReleaseQuery('shop', 'fr', ['public', 'customer', 'pro']);
    expect(query).toEqual({
      where: [
        { field: 'tenantId', operator: '==', value: 'shop' },
        { field: 'language', operator: '==', value: 'fr' },
        { field: 'audience', operator: 'in', value: ['public', 'customer', 'pro'] },
      ],
      orderBy: [{ field: 'version', direction: 'desc' }],
      limit: 4,
    });
    expect(chatReleaseQuery('shop', 'fr', ['public', 'customer', 'pro'])).toBe(query);
  });
});

describe('turns', () => {
  const turn = (seq: number, extra: Partial<ChatTurnRow> = {}): ChatTurnRow => ({
    conversationId: '11111111-2222-4333-8444-555555555555',
    tenantId: 'shop',
    treeVersion: 2,
    seq,
    at: `2026-11-30T10:00:0${seq}.000Z`,
    channel: 'web',
    actor: 'bot',
    nodeId: 'hi',
    level: 'L0',
    page: '/',
    language: 'en',
    audience: 'public',
    entry: 'launcher',
    device: 'phone',
    ...extra,
  });

  it('one CRUD create per turn; a duplicate (already saved) counts as saved', async () => {
    mem.addFailures = [
      new DoNotDevError('Request failed.', ERROR_CODES.ALREADY_EXISTS),
    ];
    await appendChatTurns([turn(1), turn(2)], null);
    const rows = mem.tables.chatbot_turns ?? [];
    expect(rows.map((r) => r.seq)).toEqual([2]);
    expect(rows[0]).toMatchObject({ audience: 'public', entry: 'launcher', device: 'phone', treeVersion: 2 });
    expect(rows[0]).not.toHaveProperty('input');
  });

  it('a rate-limit refusal rejects with its code (the queue drops the batch)', async () => {
    const refusal = new DoNotDevError('Request failed.', ERROR_CODES.RATE_LIMIT_EXCEEDED);
    mem.addFailures = [refusal];
    await expect(appendChatTurns([turn(1)], null)).rejects.toBe(refusal);
  });

  it('a retried batch is idempotent: the unique key refuses the duplicate, the read returns each turn once', async () => {
    await appendChatTurns([turn(1), turn(2)], null);
    // The database's unique index on (conversationId, seq) refuses the turn already saved.
    mem.addFailures = [new DoNotDevError('Request failed.', ERROR_CODES.ALREADY_EXISTS)];
    await appendChatTurns([turn(2), turn(3)], null);
    expect(mem.tables.chatbot_turns?.map((r) => r.seq)).toEqual([1, 2, 3]);
    const turns = await readChatTurns({ bot: 'shop', since: '2026-11-30T00:00:00.000Z' });
    expect(turns.map((t) => t.seq)).toEqual([1, 2, 3]);
    expect(turns[0]).toMatchObject({ audience: 'public', entry: 'launcher', device: 'phone' });
  });

  it("a signed-in visitor's refused duplicate is read back: the same turn is saved, another one is a conflict", async () => {
    const own = { createdById: 'u1' };
    mem.tables.chatbot_turns = [
      { ...turn(1), ...own, tenantId: 'shop', id: 'x1' },
      { ...turn(2, { actor: 'user', nodeId: 'menu' }), ...own, tenantId: 'shop', id: 'x2' },
    ];
    const duplicate = () => new DoNotDevError('Request failed.', ERROR_CODES.ALREADY_EXISTS);
    // A retried batch: the stored turn 1 is this one (actor, node, time).
    mem.addFailures = [duplicate()];
    await appendChatTurns([turn(1)], 'u1');
    // Another device wrote turn 2 (another node): a conflict, by code.
    mem.addFailures = [duplicate()];
    const failure = await appendChatTurns([turn(2)], 'u1').catch((error: unknown) => error);
    expect(isChatTurnConflict(failure)).toBe(true);
    // Nothing readable under the key (not the visitor's): saved.
    mem.addFailures = [duplicate()];
    await appendChatTurns([turn(5)], 'u1');
    expect(mem.calls.filter((call) => call === 'query chatbot_turns')).toHaveLength(3);
  });

  it("a guest's refused duplicate is never read back (counts as saved)", async () => {
    mem.addFailures = [new DoNotDevError('Request failed.', ERROR_CODES.ALREADY_EXISTS)];
    await appendChatTurns([turn(1)], null);
    expect(mem.calls.some((call) => call.startsWith('query'))).toBe(false);
  });
});

describe('signed-in conversations', () => {
  beforeEach(() => {
    mem.reports = [];
  });

  it('the view: the visitor\'s own, newest first, CHAT_HISTORY_CONVERSATIONS_MAX + 1, a report read never cached', async () => {
    mem.tables.chatbot_conversations = [
      { conversationId: 'c2', tenantId: 'shop', createdById: 'u1', acted: true, startedAt: '2026-12-07T09:00:00.000Z', lastAt: '2026-12-07T10:00:00.000Z', audience: 'public', opening: [{ type: 'userText', value: 'dry skin' }] },
      { conversationId: 'c1', tenantId: 'shop', createdById: 'u1', acted: false, startedAt: '2026-12-06T09:00:00.000Z', lastAt: '2026-12-06T09:00:00.000Z', audience: null, opening: null },
      { conversationId: 'cx', tenantId: 'shop', createdById: 'u2', acted: true, startedAt: '2026-12-06T09:00:00.000Z', lastAt: '2026-12-06T09:00:00.000Z', audience: null, opening: null },
    ];
    const all = await readChatConversations('shop', 'u1');
    expect(all.map((c) => c.conversationId)).toEqual(['c2', 'c1']);
    expect(all[0]).toEqual({
      conversationId: 'c2',
      startedAt: '2026-12-07T09:00:00.000Z',
      lastAt: '2026-12-07T10:00:00.000Z',
      audience: 'public',
      opening: { type: 'userText', value: 'dry skin' },
    });
    expect(mem.reports[0]).toEqual({
      view: 'chatbot_conversations',
      options: {
        where: [
          { field: 'tenantId', operator: '==', value: 'shop' },
          { field: 'createdById', operator: '==', value: 'u1' },
        ],
        orderBy: [{ field: 'lastAt', direction: 'desc' }],
        limit: 6,
      },
      columns: ['audience', 'conversationId', 'lastAt', 'opening', 'startedAt'],
      fetch: { staleTime: 0, gcTime: 0 },
    });
    const acted = await readChatConversations('shop', 'u1', { acted: true });
    expect(acted.map((c) => c.conversationId)).toEqual(['c2']);
  });

  it("one conversation: the visitor's turns of it, by seq", async () => {
    mem.tables.chatbot_turns = [
      { conversationId: 'c1', tenantId: 'shop', createdById: 'u1', seq: 2, at: '2026-12-07T10:00:01.000Z', actor: 'user', nodeId: 'menu', input: { choiceId: 'a' }, id: 'b' },
      { conversationId: 'c1', tenantId: 'shop', createdById: 'u1', seq: 1, at: '2026-12-07T10:00:00.000Z', actor: 'bot', nodeId: 'menu', outputs: [], id: 'a' },
      { conversationId: 'c2', tenantId: 'shop', createdById: 'u1', seq: 1, at: '2026-12-07T10:00:00.000Z', actor: 'bot', nodeId: 'menu', id: 'c' },
      { conversationId: 'c1', tenantId: 'shop', createdById: 'u2', seq: 3, at: '2026-12-07T10:00:00.000Z', actor: 'bot', nodeId: 'menu', id: 'd' },
    ];
    const turns = await readChatConversation('shop', 'u1', 'c1');
    expect(turns.map((t) => [t.seq, t.actor])).toEqual([[1, 'bot'], [2, 'user']]);
  });
});
