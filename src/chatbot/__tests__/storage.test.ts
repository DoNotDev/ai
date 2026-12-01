// packages/features/ai/src/chatbot/__tests__/storage.test.ts
// The bot's storage as CRUD calls: draft save, publish (version N = latest + 1, release rows of
// every role x tier x language first, partial rows of a failed publish removed, the version row
// last, then the draft), the visitor's release query, turn appends (duplicate = saved, any other
// failure rejects: the rate limit by code), and the admin's turn read.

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
  readChatTurns,
  saveChatDraft,
} from '../storage';

const contract: ChatHostContract = { facts: [], params: [], actions: [], lookups: [], cards: [] };

const document: ChatTreeDocument = {
  tenantId: 'shop',
  namespace: 'chatbot',
  version: 0,
  tree: {
    version: 1,
    roots: [{ when: { fact: 'tier', op: 'eq', value: 'pro' }, node: 'pro' }, { node: 'hi' }],
    nodes: {
      hi: { kind: 'message', text: { key: 'hi' } },
      pro: { kind: 'message', text: { key: 'pro' } },
    },
  },
  messages: { en: { hi: 'Hi', pro: 'Hi pro' }, fr: { hi: 'Salut', pro: 'Salut pro' } },
  contract,
};

const AUDIENCES = [
  { role: 'guest', tier: 'free' },
  { role: 'user', tier: 'pro' },
];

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
    const published = await publishChatDocument(document, AUDIENCES);
    expect(published.version).toBe(4);
    expect(mem.calls.filter((c) => !c.startsWith('query'))).toEqual([
      'bulk chatbot_releases +4 -0',
      'add chatbot_documents available',
      'delete chatbot_documents',
    ]);
    const releases = mem.tables.chatbot_releases ?? [];
    expect(releases.map((r) => `${String(r.role)}/${String(r.tier)}:${String(r.language)}:v${String(r.version)}`)).toEqual([
      'guest/free:en:v4',
      'guest/free:fr:v4',
      'user/pro:en:v4',
      'user/pro:fr:v4',
    ]);
    // Each release is its audience's cut: the guest never receives the pro start.
    const guestTree = releases[0]?.tree as ChatTreeDocument['tree'];
    expect(Object.keys(guestTree.nodes)).toEqual(['hi']);
    expect(mem.tables.chatbot_documents?.filter((r) => r.status === 'draft')).toEqual([]);
  });

  it('a failed publish writes no version row; publishing again removes its partial rows', async () => {
    mem.bulkFailed = [{ op: 'insert', error: 'network' }];
    await expect(publishChatDocument(document, AUDIENCES)).rejects.toThrow(/release rows not written/);
    expect(mem.tables.chatbot_documents ?? []).toEqual([]);

    // A partial row of version 1 left behind by an interrupted publish.
    mem.bulkFailed = [];
    mem.tables.chatbot_releases = [
      { id: 'partial', status: 'available', tenantId: 'shop', version: 1, role: 'guest', tier: 'free', language: 'en' },
    ];
    mem.calls = [];
    const published = await publishChatDocument(document, AUDIENCES);
    expect(published.version).toBe(1);
    expect(mem.calls).toContain('bulk chatbot_releases +4 -1');
    expect(mem.tables.chatbot_releases?.map((r) => r.id)).not.toContain('partial');
    expect(mem.tables.chatbot_releases).toHaveLength(4);
  });
});

describe('release query', () => {
  it('the visitor role, tier and language, latest version, one row; same object for the same key', () => {
    const query = chatReleaseQuery('shop', 'fr', { role: 'user', tier: 'pro' });
    expect(query).toEqual({
      where: [
        { field: 'tenantId', operator: '==', value: 'shop' },
        { field: 'language', operator: '==', value: 'fr' },
        { field: 'role', operator: '==', value: 'user' },
        { field: 'tier', operator: '==', value: 'pro' },
      ],
      orderBy: [{ field: 'version', direction: 'desc' }],
      limit: 1,
    });
    expect(chatReleaseQuery('shop', 'fr', { role: 'user', tier: 'pro' })).toBe(query);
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
    role: 'guest',
    tier: 'free',
    entry: 'launcher',
    device: 'phone',
    ...extra,
  });

  it('one CRUD create per turn; a duplicate (already saved) counts as saved', async () => {
    mem.addFailures = [
      new DoNotDevError('Request failed.', ERROR_CODES.ALREADY_EXISTS),
    ];
    await appendChatTurns([turn(1), turn(2)]);
    const rows = mem.tables.chatbot_turns ?? [];
    expect(rows.map((r) => r.seq)).toEqual([2]);
    expect(rows[0]).toMatchObject({ role: 'guest', tier: 'free', entry: 'launcher', device: 'phone', treeVersion: 2 });
    expect(rows[0]).not.toHaveProperty('input');
  });

  it('a rate-limit refusal rejects with its code (the queue drops the batch)', async () => {
    const refusal = new DoNotDevError('Request failed.', ERROR_CODES.RATE_LIMIT_EXCEEDED);
    mem.addFailures = [refusal];
    await expect(appendChatTurns([turn(1)])).rejects.toBe(refusal);
  });

  it('a retried batch is idempotent: the unique key refuses the duplicate, the read returns each turn once', async () => {
    await appendChatTurns([turn(1), turn(2)]);
    // The database's unique index on (conversationId, seq) refuses the turn already saved.
    mem.addFailures = [new DoNotDevError('Request failed.', ERROR_CODES.ALREADY_EXISTS)];
    await appendChatTurns([turn(2), turn(3)]);
    expect(mem.tables.chatbot_turns?.map((r) => r.seq)).toEqual([1, 2, 3]);
    const turns = await readChatTurns({ bot: 'shop', since: '2026-11-30T00:00:00.000Z' });
    expect(turns.map((t) => t.seq)).toEqual([1, 2, 3]);
    expect(turns[0]).toMatchObject({ role: 'guest', tier: 'free', entry: 'launcher', device: 'phone' });
  });
});
