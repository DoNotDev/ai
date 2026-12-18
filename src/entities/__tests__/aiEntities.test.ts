// packages/features/ai/src/entities/__tests__/aiEntities.test.ts
// The V2 entities (ai_*): the admin console's access through the generated CRUD (read turns,
// tasks, versions, reports, faq entries and the bot's settings; create and edit the settings,
// validated whole against BotSettingsSchema; create, edit and delete faq entries; a report's
// status), every other operation server-only (no policy: no API role reaches it); every SQL
// function but the faq trigger is SECURITY INVOKER and refuses any role but service_role from
// inside (never REVOKE EXECUTE: Postgres 17.6 crashes on it); client-echoed ids are UUID-checked
// before any cast; guest adoption is one UPDATE … RETURNING; turns are numbered under the
// context's row lock, carry the visitor's text and the bot's reply, and are purged past the bot's
// retention. Stats count a period [since, until); unanswered texts are grouped by their
// normalized form, handled ones (one boolean on the turn, flagged by the same key) left out; the
// conversations view is read by admins (security_invoker); a publish updates the bot and records
// its version in one function that keeps the last ones; the bot serves live faq entries only and
// a crawled entry's content is the crawl's.

import { describe, expect, it } from 'vitest';

import { AI_LIMITS, AI_PROBLEM_PHOTOS, BotSettingsSchema, EDITABLE } from '@donotdev/core';

import {
  aiBotEntity,
  aiBotVersionEntity,
  aiConsoleEntities,
  aiContextEntity,
  aiConversationView,
  aiFaqEntryEntity,
  aiReportEntity,
  aiTaskEntity,
  aiTurnEntity,
  tenantAIEntities,
} from '../index';

const entities = [
  aiContextEntity,
  aiTurnEntity,
  aiTaskEntity,
  aiBotEntity,
  aiBotVersionEntity,
  aiFaqEntryEntity,
  aiReportEntity,
];
const allSql = entities.map((e) => e.sql ?? '').join('\n');

/** Each `CREATE OR REPLACE FUNCTION` with its body. */
const functions = [...allSql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\$fn\$([\s\S]*?)\$fn\$;/g)].map(
  ([, name, body]) => ({ name: name!, body: body! })
);

describe('ai_* entities', () => {
  it("the console's admin access through the CRUD, the server's writes kept; bot settings one row per bot", () => {
    const s = 'server';
    const access = (create: string, read: string, update: string, del: string) => ({ create, read, update, delete: del });
    // what the admin console does: read turns, tasks, versions; create and edit the settings and
    // faq entries (delete these); a report's status
    expect(aiContextEntity.access).toEqual(access(s, s, s, s));
    expect(aiTaskEntity.access).toEqual(access(s, 'admin', s, s));
    expect(aiTurnEntity.access).toEqual(access(s, 'admin', s, s));
    expect(aiBotVersionEntity.access).toEqual(access(s, 'admin', s, s));
    expect(aiBotEntity.access).toEqual(access('admin', 'admin', 'admin', s));
    expect(aiFaqEntryEntity.access).toEqual(access('admin', 'admin', 'admin', 'admin'));
    expect(aiReportEntity.access).toEqual(access(s, 'admin', 'admin', s));
    // an admin edits only these columns; the rest is the server's
    const editable = (entity: { fields: Record<string, { editable?: unknown }> }) =>
      Object.entries(entity.fields).flatMap(([name, f]) => (f.editable === true ? [name] : []));
    expect(editable(aiBotEntity)).toEqual(['draft']);
    // the bot id is set at create, never changed
    expect(aiBotEntity.fields.bot).toMatchObject({ editable: EDITABLE.CREATE_ONLY });
    expect(editable(aiReportEntity)).toEqual(['reportStatus']);
    expect(editable(aiFaqEntryEntity)).toEqual(['bot', 'language', 'key', 'question', 'answer', 'permission', 'actions']);
    for (const entity of [aiTurnEntity, aiBotVersionEntity]) expect(editable(entity), entity.collection).toEqual([]);
    expect(aiBotEntity.uniqueKeys).toEqual([{ fields: ['bot'] }]);
    // the conversations view: revoked from every API role, then selectable by the signed-in (its
    // security_invoker applies the turns' policies: admins only) and the server; the only GRANT
    const revoke = aiTurnEntity.sql!.indexOf('REVOKE ALL ON public."ai_conversations" FROM PUBLIC, anon, authenticated;');
    const grant = aiTurnEntity.sql!.indexOf('GRANT SELECT ON public."ai_conversations" TO authenticated, service_role;');
    expect(revoke).toBeGreaterThan(-1);
    expect(revoke).toBeLessThan(grant);
    expect(allSql.match(/GRANT\s/g)).toHaveLength(1);
  });

  it('the conversations view carries every inbox filter, the text search included, as columns', () => {
    const sql = aiTurnEntity.sql!;
    // the text search: typed texts and text replies, one per line
    expect(sql).toMatch(
      /AS reports,\s+coalesce\(string_agg\(concat_ws\(chr\(10\), t\.text, t\.reply\), chr\(10\)\)\s+FILTER \(WHERE t\.text IS NOT NULL OR t\.reply IS NOT NULL\), ''\) AS texts\s+FROM/
    );
    expect(sql).toContain("jsonb_agg(DISTINCT t.capability) FILTER (WHERE t.capability IS NOT NULL), '[]'::jsonb) AS capabilities");
    expect(sql).toContain("jsonb_agg(DISTINCT t.outcome) FILTER (WHERE t.outcome IS NOT NULL), '[]'::jsonb) AS outcomes");
    expect(sql).toMatch(/\(SELECT count\(\*\) FROM public\."ai_reports" r\s+WHERE r\.bot = t\.bot AND r\.context_id = t\.context_id\) AS reports/);
    expect(Object.keys(aiConversationView.entries)).toEqual([
      'contextId',
      'bot',
      'createdById',
      'startedAt',
      'lastAt',
      'turns',
      'routes',
      'ratingsUp',
      'ratingsDown',
      'capabilities',
      'outcomes',
      'reports',
    ]);
    // filtered on, never read
    expect(aiConversationView.entries).not.toHaveProperty('texts');
  });

  it('every function but the guards calls the service-role guard first; no definer rights, no REVOKE', () => {
    const names = functions.map((f) => f.name);
    expect(new Set(names)).toEqual(
      new Set([
        'ai_assert_service_role',
        'ai_context_open',
        'ai_context_check',
        'ai_turn_append',
        'ai_turn_stats',
        'ai_turn_unanswered',
        'ai_turn_unanswered_handled',
        'ai_bot_publish',
        'ai_faq_read',
        'ai_faq_sync',
        'ai_faq_fed_guard',
      ])
    );
    for (const { name, body } of functions) {
      // the faq trigger runs for the CRUD's own writes (authenticated): it guards, never refuses the role
      if (name === 'ai_assert_service_role' || name === 'ai_faq_fed_guard') continue;
      expect(body.split('BEGIN')[1]!.trim().startsWith('PERFORM public.ai_assert_service_role();'), name).toBe(true);
    }
    expect(allSql).toContain("IF current_user IS DISTINCT FROM 'service_role' THEN");
    expect(allSql).not.toMatch(/SECURITY DEFINER/i);
    expect(allSql).not.toMatch(/REVOKE\s+(ALL|EXECUTE)\s+ON\s+FUNCTION/i);
    expect(allSql.match(/SET search_path = ''/g)).toHaveLength(functions.length);
  });

  it('faq entries: reads filter on the caller\'s permissions in SQL and serve live rows; a feeder syncs only its own rows', () => {
    const read = functions.find((f) => f.name === 'ai_faq_read')!.body;
    expect(read).toContain('(e.permission IS NULL OR e.permission = ANY (p_permissions))');
    expect(read).toContain("AND e.status NOT IN ('draft', 'deleted')");
    const sync = functions.find((f) => f.name === 'ai_faq_sync')!.body;
    expect(sync).toContain("IF p_feeder IS DISTINCT FROM 'crawl' THEN");
    expect(sync).toContain('e.feeder IS DISTINCT FROM p_feeder');
    expect(sync).toMatch(/DELETE FROM public\."ai_faq_entries" e\s+WHERE e\.bot = p_bot AND e\.feeder = p_feeder/);
    expect(sync).toContain('WHERE e.hash IS DISTINCT FROM EXCLUDED.hash');
    // a deleted entry (the admin's CRUD delete) frees its identity: the unique key covers live rows only
    expect(sync).toContain("AND e.status <> 'deleted'");
    expect(sync).toContain("ON CONFLICT (bot, language, key) WHERE status <> 'deleted' DO UPDATE");
    const sql = aiFaqEntryEntity.sql ?? '';
    expect(sql.indexOf('DROP INDEX IF EXISTS public.ai_faq_entries_identity_idx;')).toBeLessThan(
      sql.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS ai_faq_entries_live_identity_idx')
    );
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS ai_faq_entries_live_identity_idx\s+ON public\."ai_faq_entries" \(bot, language, key\)\s+WHERE status <> 'deleted';/
    );
    // the merged saves are gone: the admin writes entries through the CRUD
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.ai_faq_save(text, text, text, jsonb);');
  });

  it("faq entries: a crawled entry's content is the crawl's; the CRUD may change its status only", () => {
    const guard = functions.find((f) => f.name === 'ai_faq_fed_guard')!.body;
    expect(guard).toContain("IF current_user NOT IN ('anon', 'authenticated') OR OLD.feeder = 'editor' THEN");
    for (const column of ['question', 'answer', 'permission', 'actions', 'feeder', 'source', 'hash'])
      expect(guard, column).toContain(`NEW.${column}`);
    expect(guard).not.toContain('NEW.status');
    expect(guard).toContain("USING ERRCODE = 'insufficient_privilege'");
    expect(aiFaqEntryEntity.sql).toMatch(
      /CREATE TRIGGER ai_faq_entries_fed_guard\s+BEFORE UPDATE ON public\."ai_faq_entries"\s+FOR EACH ROW EXECUTE FUNCTION public\.ai_faq_fed_guard\(\);/
    );
  });

  it('contexts: a client id is UUID-checked; resume own or adopt a live guest one in one UPDATE; check needs the owner', () => {
    const open = functions.find((f) => f.name === 'ai_context_open')!.body;
    expect(open).toMatch(/IF p_requested ~ '[^']+' THEN\s+UPDATE/);
    expect(open).toContain('subject IS NULL AND seen_at > clock_timestamp() - make_interval(secs => p_idle_seconds)');
    expect(open).toContain('RETURNING id INTO v_id;');
    const check = functions.find((f) => f.name === 'ai_context_check')!.body;
    expect(check).toContain('subject IS NOT DISTINCT FROM p_subject');
    expect(check).toMatch(/p_context !~ '[^']+'/);
  });

  it('turns: numbered under the context row lock, unique per context, returning the seq', () => {
    const turns = aiTurnEntity.sql ?? '';
    expect(turns).toMatch(/ai_turn_append\(p_turn jsonb\)\s+RETURNS integer/);
    const append = functions.find((f) => f.name === 'ai_turn_append')!.body;
    expect(append.indexOf('FOR UPDATE')).toBeLessThan(append.indexOf('max(seq)'));
    expect(append).toContain('RETURN v_seq;');
    expect(turns).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS ai_turns_context_seq_idx\s+ON public\."ai_turns" \(context_id, seq\);/);
    expect(turns).toContain('ON DELETE SET NULL');
    expect(turns).toContain('WITH (security_invoker = true)');
    expect(append).toContain("p_turn->>'text', p_turn->>'reply'");
    expect(aiTurnEntity.fields).toHaveProperty('text');
    expect(aiTurnEntity.fields).toHaveProperty('reply');
  });

  it('turns keep the answer as sent (message); a turn with one marks its context acted', () => {
    const append = functions.find((f) => f.name === 'ai_turn_append')!.body;
    expect(aiTurnEntity.fields.message).toMatchObject({ type: 'map' });
    expect(append).toContain("v_message jsonb := nullif(p_turn->'message', 'null'::jsonb);");
    expect(append).toContain("p_turn->>'text', p_turn->>'reply', v_message");
    expect(append).toMatch(
      /IF v_message IS NOT NULL AND NOT v_test THEN\s+UPDATE public\."ai_contexts" SET acted_at = \(p_turn->>'at'\)::timestamptz\s+WHERE id = v_context::uuid;/
    );
    // the context row is locked before the act moves
    expect(append.indexOf('FOR UPDATE')).toBeLessThan(append.indexOf('SET acted_at'));
    expect(aiContextEntity.fields.actedAt).toMatchObject({ type: 'timestamp' });
    expect(aiContextEntity.sql).toMatch(
      /CREATE INDEX IF NOT EXISTS ai_contexts_acted_idx\s+ON public\."ai_contexts" \(bot, subject, acted_at DESC\)\s+WHERE acted_at IS NOT NULL;/
    );
  });

  it('the conversations view counts the thumbs up and down of each conversation (the poor-ratings filter)', () => {
    const turns = aiTurnEntity.sql ?? '';
    expect(turns).toContain("count(*) FILTER (WHERE t.rating = 'up') AS ratings_up");
    expect(turns).toContain("count(*) FILTER (WHERE t.rating = 'down') AS ratings_down");
  });

  it('stats: one guarded jsonb over the bot\'s turns of a period; the first (since-only) version dropped', () => {
    const stats = functions.find((f) => f.name === 'ai_turn_stats')!.body;
    expect(stats).toContain('WHERE bot = p_bot AND at >= p_since AND at < p_until');
    for (const key of ['conversations', 'calls', 'routes', 'errors', 'ratingsUp', 'ratingsDown', 'capabilities', 'outcomes'])
      expect(stats).toContain(`'${key}'`);
    expect(stats).toContain("'errors', (SELECT count(*) FROM t WHERE kind = 'call' AND http_status <> 200)");
    const turns = aiTurnEntity.sql ?? '';
    expect(turns).toContain('ai_turn_stats(p_bot text, p_since timestamptz, p_until timestamptz)');
    // dropped before the new one: two overloads would make a call ambiguous
    expect(turns.indexOf('DROP FUNCTION IF EXISTS public.ai_turn_stats(text, timestamptz);')).toBeGreaterThan(-1);
    expect(turns.indexOf('DROP FUNCTION IF EXISTS public.ai_turn_stats(text, timestamptz);')).toBeLessThan(
      turns.indexOf('CREATE OR REPLACE FUNCTION public.ai_turn_stats(')
    );
  });

  it('unanswered: off-topic texts of a period, grouped normalized, most frequent first, capped', () => {
    const unanswered = functions.find((f) => f.name === 'ai_turn_unanswered')!.body;
    expect(unanswered).toContain("lower(btrim(regexp_replace(t.text, '\\s+', ' ', 'g'))) AS key");
    expect(unanswered).toContain("t.kind = 'route' AND t.outcome = 'offtopic'");
    expect(unanswered).toContain('t.at >= p_since AND t.at < p_until');
    expect(unanswered).toContain("btrim(t.text) <> ''");
    expect(unanswered).toContain('(array_agg(t.text ORDER BY t.at DESC))[1] AS text');
    // grouped by (normalized text, language): the same text in two languages is two rows
    expect(unanswered).toContain('t.language AS language');
    expect(unanswered).toContain('GROUP BY 1, t.language');
    expect(unanswered).toContain("'language', u.language");
    expect(unanswered).toMatch(/ORDER BY n DESC, last_at DESC, key, t\.language\s+LIMIT p_limit/);
  });

  it('router outcomes: stored clarify turns are rewritten offtopic (outcome and message), once', () => {
    const turns = aiTurnEntity.sql ?? '';
    expect(turns).toContain(`SET outcome = 'offtopic',`);
    expect(turns).toContain(`jsonb_set(message, '{outcome}', '"offtopic"')`);
    expect(turns).toContain(`WHERE outcome = 'clarify';`);
  });

  it('handled: one boolean on the turn; the flag uses the list\'s key, the list skips flagged turns', () => {
    expect(aiTurnEntity.fields.handled).toMatchObject({ type: 'boolean', visibility: 'admin' });
    expect(functions.find((f) => f.name === 'ai_turn_unanswered')!.body).toContain('AND t.handled IS NOT TRUE');
    const turns = aiTurnEntity.sql ?? '';
    expect(turns).toMatch(/ai_turn_unanswered_handled\(p_bot text, p_text text, p_language text\)\s+RETURNS integer/);
    const handled = functions.find((f) => f.name === 'ai_turn_unanswered_handled')!.body;
    expect(handled).toContain('UPDATE public."ai_turns" t SET handled = true');
    expect(handled).toContain('WHERE t.bot = p_bot AND t.language = p_language AND t.test IS NOT TRUE');
    expect(handled).toContain("t.kind = 'route' AND t.outcome = 'offtopic' AND t.handled IS NOT TRUE");
    expect(handled).toContain(
      "AND lower(btrim(regexp_replace(t.text, '\\s+', ' ', 'g'))) = lower(btrim(regexp_replace(p_text, '\\s+', ' ', 'g')));"
    );
    expect(handled).toContain('GET DIAGNOSTICS v_count = ROW_COUNT;');
  });

  it('inbox: the console reads the conversations view (useReport); the list function is dropped', () => {
    expect(aiTurnEntity.sql).toContain(
      'DROP FUNCTION IF EXISTS public.ai_conversation_list(text, jsonb, timestamptz, text, integer);'
    );
    expect(aiReportEntity.sql).toMatch(
      /CREATE INDEX IF NOT EXISTS ai_reports_context_idx\s+ON public\."ai_reports" \(bot, context_id\);/
    );
  });

  it("a report keeps the problem's reason and its photos: admin-only, never edited, the photos private files", () => {
    // text, not a select: the app names its own reasons, a CHECK on a list would refuse them
    expect(aiReportEntity.fields.reason).toMatchObject({ type: 'text', visibility: 'admin', editable: false });
    expect(aiReportEntity.fields.photos).toMatchObject({
      type: 'files',
      visibility: 'admin',
      editable: false,
      options: {
        fieldSpecific: {
          private: true,
          accept: AI_PROBLEM_PHOTOS.accept.join(','),
          maxSize: AI_PROBLEM_PHOTOS.maxSize,
        },
      },
    });
  });

  it('versions: publish updates the bot and records the version in one function, the last ones kept', () => {
    const publish = functions.find((f) => f.name === 'ai_bot_publish')!.body;
    const update = publish.indexOf('UPDATE public."ai_bots" SET published = p_settings, published_at = p_at');
    const insertBot = publish.indexOf('INSERT INTO public."ai_bots" (bot, draft, published, published_at)');
    const insertVersion = publish.indexOf('INSERT INTO public."ai_bot_versions" (bot, settings, note, author, published_at)');
    const cap = publish.indexOf('DELETE FROM public."ai_bot_versions" v');
    expect(update).toBeGreaterThan(-1);
    expect(update).toBeLessThan(insertBot);
    expect(insertBot).toBeLessThan(insertVersion);
    expect(insertVersion).toBeLessThan(cap);
    expect(publish).toContain(`LIMIT ${AI_LIMITS.BOT_VERSIONS_KEPT}`);
    expect(publish).toContain('ORDER BY k.published_at DESC, k.id');
    expect(publish).toContain('RETURN v_id::text;');
    expect(aiBotVersionEntity.fields.settings).toMatchObject({ type: 'map', validation: { required: true } });
    expect(aiBotVersionEntity.fields.note).toMatchObject({
      validation: { required: true, maxLength: AI_LIMITS.VERSION_NOTE_MAX },
    });
    expect(aiBotVersionEntity.sql).toMatch(
      /CREATE INDEX IF NOT EXISTS ai_bot_versions_bot_idx\s+ON public\."ai_bot_versions" \(bot, published_at DESC, id\);/
    );
  });

  it('settings: the admin writes the draft through the CRUD, validated whole; the merge function is dropped', () => {
    expect(aiBotEntity.fields.draft).toMatchObject({
      type: 'map',
      editable: true,
      validation: { required: true, schema: BotSettingsSchema },
    });
    expect(aiBotEntity.fields.published).toMatchObject({ editable: false, validation: { schema: BotSettingsSchema } });
    expect(aiBotEntity.sql).toContain('DROP FUNCTION IF EXISTS public.ai_bot_draft_edit(text, jsonb, jsonb, jsonb);');
    expect(aiBotEntity.sql).not.toContain('CREATE OR REPLACE FUNCTION public.ai_bot_draft_edit');
  });

  it('retention: a daily pg_cron purge of the turns older than the published retentionDays', () => {
    const bots = aiBotEntity.sql ?? '';
    expect(bots).toContain("SELECT cron.schedule(\n  'ai-turns-retention',");
    expect(bots).toContain("jsonb_typeof(b.published->'retentionDays') = 'number'");
    expect(bots).toContain("make_interval(days => (b.published->>'retentionDays')::integer)");
  });

  it('faq entry labels are the texts the console shows; the other tables, which no screen renders, keep names and values', () => {
    expect(aiFaqEntryEntity.fields.question.label).toBe('ai:capability.faqEntries.output.entries.fields.question.title');
    for (const entity of entities.filter((own) => own !== aiFaqEntryEntity))
      for (const field of Object.values(entity.fields as Record<string, { label: string; validation?: { options?: unknown } }>)) {
        expect(field.label).not.toMatch(/^ai:/);
        const options = Array.isArray(field.validation?.options) ? (field.validation.options as { label: string }[]) : [];
        for (const option of options) expect(option.label).not.toMatch(/^ai:/);
      }
  });
});

describe('test turns (the admin test mode)', () => {
  it('a boolean column written by ai_turn_append, never acting the context', () => {
    expect(aiTurnEntity.fields.test).toMatchObject({ type: 'boolean', visibility: 'admin' });
    const append = functions.find((f) => f.name === 'ai_turn_append')!.body;
    expect(append).toContain("v_test boolean := coalesce((p_turn->>'test')::boolean, false);");
    expect(append).toMatch(/reply, message, test\s*\)/);
    expect(append).toContain('IF v_message IS NOT NULL AND NOT v_test THEN');
  });

  it('out of the conversations view, the stats and the unanswered texts', () => {
    const sql = aiTurnEntity.sql ?? '';
    expect(sql).toMatch(/FROM public\."ai_turns" t\s+WHERE t\.test IS NOT TRUE\s+GROUP BY t\.context_id/);
    const body = (name: string) => functions.find((f) => f.name === name)!.body;
    expect(body('ai_turn_stats')).toContain('AND test IS NOT TRUE');
    expect(body('ai_turn_unanswered')).toContain('AND t.test IS NOT TRUE');
  });
});

describe('tenantAIEntities', () => {
  const tenant = tenantAIEntities({ provider: 'tenant' });
  const names = Object.keys(aiConsoleEntities) as (keyof typeof aiConsoleEntities)[];

  it("the console's entities, each row its bot's tenant: the tenant's members where the app's admins were", () => {
    expect(Object.keys(tenant)).toEqual(names);
    for (const name of names) {
      const own = aiConsoleEntities[name];
      const scoped = tenant[name];
      expect(scoped.collection, name).toBe(own.collection);
      expect(scoped.scope, name).toEqual({ field: 'bot', provider: 'tenant' });
      // the server's operations stay the server's
      for (const [operation, audience] of Object.entries(own.access))
        expect(scoped.access, `${name}.${operation}`).toHaveProperty(
          operation,
          audience === 'admin' ? { tenantRole: true } : audience
        );
      // the tenant is chosen at create, never moved
      expect(scoped.fields.bot, name).toMatchObject({
        editable: EDITABLE.CREATE_ONLY,
        validation: { required: true, maxLength: own.fields.bot.validation.maxLength },
      });
    }
  });

  it('the same fields and rules, none left to admins; the framework entities untouched', () => {
    for (const name of names) {
      const own: Record<string, { visibility?: unknown; validation?: unknown }> = aiConsoleEntities[name].fields;
      const scoped: typeof own = tenant[name].fields;
      expect(Object.keys(scoped).sort(), name).toEqual(Object.keys(own).sort());
      // (`status` is the framework's, admins only on every entity)
      for (const [field, { visibility }] of Object.entries(scoped))
        if (field !== 'status') expect(visibility, `${name}.${field}`).not.toBe('admin');
      expect(aiConsoleEntities[name], name).not.toHaveProperty('scope');
    }
    // the settings keep their whole-document check
    expect(tenant.aiBotEntity.fields.draft.validation).toEqual(aiBotEntity.fields.draft.validation);
    expect(tenant.aiBotEntity.uniqueKeys).toEqual([{ fields: ['bot'] }]);
  });

  it("the conversations view reads the visitor's account as its caller: a signed-in user gets that column", () => {
    expect(tenant.aiTurnEntity.sql!.startsWith(aiTurnEntity.sql!)).toBe(true);
    expect(tenant.aiTurnEntity.sql!.slice(aiTurnEntity.sql!.length).trim()).toBe(
      'GRANT SELECT (created_by_id) ON public."ai_turns" TO dndev_user;'
    );
    for (const name of names.filter((n) => n !== 'aiTurnEntity'))
      expect(tenant[name].sql, name).toBe(aiConsoleEntities[name].sql ?? '');
  });
});
