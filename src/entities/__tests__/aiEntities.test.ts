// packages/features/ai/src/entities/__tests__/aiEntities.test.ts
// The V2 entities (ai_*): every table server-only (no policy: no API role reads or writes it);
// every SQL function is SECURITY INVOKER and refuses any role but service_role from inside (never
// REVOKE EXECUTE: Postgres 17.6 crashes on it); client-echoed ids are UUID-checked before any
// cast; guest adoption is one UPDATE … RETURNING; turns are numbered under the context's row lock,
// carry the visitor's text and the bot's reply, and are purged past the bot's retention.

import { describe, expect, it } from 'vitest';

import {
  aiBotEntity,
  aiContextEntity,
  aiFaqEntryEntity,
  aiReportEntity,
  aiTaskEntity,
  aiTurnEntity,
} from '../index';

const entities = [
  aiContextEntity,
  aiTurnEntity,
  aiTaskEntity,
  aiBotEntity,
  aiFaqEntryEntity,
  aiReportEntity,
];
const allSql = entities.map((e) => e.sql ?? '').join('\n');

/** Each `CREATE OR REPLACE FUNCTION` with its body. */
const functions = [...allSql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\$fn\$([\s\S]*?)\$fn\$;/g)].map(
  ([, name, body]) => ({ name: name!, body: body! })
);

describe('ai_* entities', () => {
  it('every table is server-only on every operation; bot settings one row per bot', () => {
    const serverOnly = { create: 'server', read: 'server', update: 'server', delete: 'server' };
    for (const entity of entities) expect(entity.access, entity.collection).toEqual(serverOnly);
    expect(aiBotEntity.uniqueKeys).toEqual([{ fields: ['bot'] }]);
    expect(aiTurnEntity.sql).toContain('REVOKE ALL ON public."ai_conversations" FROM PUBLIC, anon, authenticated;');
    expect(allSql).not.toMatch(/GRANT\s/);
  });

  it('every function but the guard calls the service-role guard first; no definer rights, no REVOKE', () => {
    const names = functions.map((f) => f.name);
    expect(new Set(names)).toEqual(
      new Set([
        'ai_assert_service_role',
        'ai_context_open',
        'ai_context_check',
        'ai_turn_append',
        'ai_turn_stats',
        'ai_faq_read',
        'ai_faq_sync',
      ])
    );
    for (const { name, body } of functions) {
      if (name === 'ai_assert_service_role') continue;
      expect(body.split('BEGIN')[1]!.trim().startsWith('PERFORM public.ai_assert_service_role();'), name).toBe(true);
    }
    expect(allSql).toContain("IF current_user IS DISTINCT FROM 'service_role' THEN");
    expect(allSql).not.toMatch(/SECURITY DEFINER/i);
    expect(allSql).not.toMatch(/REVOKE\s+(ALL|EXECUTE)\s+ON\s+FUNCTION/i);
    expect(allSql.match(/SET search_path = ''/g)).toHaveLength(functions.length);
  });

  it('faq entries: reads filter on the caller\'s permissions in SQL; a feeder syncs only its own rows', () => {
    const read = functions.find((f) => f.name === 'ai_faq_read')!.body;
    expect(read).toContain('(e.permission IS NULL OR e.permission = ANY (p_permissions))');
    const sync = functions.find((f) => f.name === 'ai_faq_sync')!.body;
    expect(sync).toContain("IF p_feeder IS DISTINCT FROM 'crawl' THEN");
    expect(sync).toContain('e.feeder IS DISTINCT FROM p_feeder');
    expect(sync).toMatch(/DELETE FROM public\."ai_faq_entries" e\s+WHERE e\.bot = p_bot AND e\.feeder = p_feeder/);
    expect(sync).toContain('WHERE e.hash IS DISTINCT FROM EXCLUDED.hash');
    expect(aiFaqEntryEntity.sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS ai_faq_entries_identity_idx\s+ON public\."ai_faq_entries" \(bot, language, key\);/);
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
      /IF v_message IS NOT NULL THEN\s+UPDATE public\."ai_contexts" SET acted_at = \(p_turn->>'at'\)::timestamptz\s+WHERE id = v_context::uuid;/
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

  it('stats: one guarded jsonb over the bot\'s turns since a time', () => {
    const stats = functions.find((f) => f.name === 'ai_turn_stats')!.body;
    expect(stats).toContain('WHERE bot = p_bot AND at >= p_since');
    for (const key of ['conversations', 'calls', 'routes', 'ratingsUp', 'ratingsDown', 'capabilities', 'outcomes'])
      expect(stats).toContain(`'${key}'`);
  });

  it('retention: a daily pg_cron purge of the turns older than the published retentionDays', () => {
    const bots = aiBotEntity.sql ?? '';
    expect(bots).toContain("SELECT cron.schedule(\n  'ai-turns-retention',");
    expect(bots).toContain("jsonb_typeof(b.published->'retentionDays') = 'number'");
    expect(bots).toContain("make_interval(days => (b.published->>'retentionDays')::integer)");
  });

  it('labels are the names and values, never ai text keys (no screen renders these tables)', () => {
    for (const entity of entities)
      for (const field of Object.values(entity.fields as Record<string, { label: string; validation?: { options?: unknown } }>)) {
        expect(field.label).not.toMatch(/^ai:/);
        const options = Array.isArray(field.validation?.options) ? (field.validation.options as { label: string }[]) : [];
        for (const option of options) expect(option.label).not.toMatch(/^ai:/);
      }
  });
});
