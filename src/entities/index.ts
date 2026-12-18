// packages/features/ai/src/entities/index.ts

/**
 * @fileoverview Chatbot entities (`@donotdev/ai/entities`)
 * @description The storage of the AI capabilities (`AI_STORAGE`) as plain framework entities.
 * With `appConfig.ai.chatbot` set, `dn generate sql` / `dn setup supabase` include them
 * (`FRAMEWORK_ENTITY_FEATURES`, packages/tooling): the tables, their CHECK constraints (from the
 * field validation below) and each entity's own SQL (server functions, guarded). The app declares
 * nothing. Visitors reach the data through the capabilities of the `ai` function only (the public
 * API, with their rights). The app's admins manage the bot's capabilities and review its use
 * through the generated CRUD of these entities (each `access` below: the bot's settings created
 * and edited; faq entries created, edited and deleted; a report's status edited; turns, versions,
 * tasks and the conversations view read; `SERVER_ONLY` for the rest: no policy, so no API role
 * reaches it) and through the admin function (`ai-admin`: publish, restore, approve / refuse,
 * report reply, unanswered handled, stats, capabilities, texts, script). Turns, versions,
 * contexts and tasks are written by the server only. Field and option labels are the names and
 * values (no texts).
 * - `aiContextEntity` (`ai_contexts`): conversation contexts `ai/list` issues.
 * - `aiTurnEntity` (`ai_turns`): the log (calls, routes, what was said and answered), numbered
 *   per context by `ai_turn_append`, counted by `ai_turn_stats`; view `ai_conversations` (one row
 *   per conversation, read by the admin).
 * - `aiTaskEntity` (`ai_tasks`): approval tasks.
 * - `aiBotEntity` (`ai_bots`): per-bot settings, draft and published; the daily purge of the
 *   turns older than the published `retentionDays`.
 * - `aiBotVersionEntity` (`ai_bot_versions`): every publish (settings, note, author, date), the
 *   last `AI_LIMITS.BOT_VERSIONS_KEPT` per bot; publish is one function (`ai_bot_publish`).
 * - `aiFaqEntryEntity` (`ai_faq_entries`): faq entries (editor, crawl), each with its
 *   `permission`, read filtered in SQL (`ai_faq_read`); the bot serves live rows only (not draft,
 *   not deleted).
 * - `aiReportEntity` (`ai_reports`): reports (contact form, problem, bug) and their replies,
 *   indexed by conversation (the inbox's report filter, a conversation's reports).
 * Idempotency keys are the framework's (`idempotency` table, `@donotdev/functions`). Every SQL
 * function refuses any role but `service_role` from inside (`ai_assert_service_role`).
 *
 * An app with one bot per tenant defines the tables the console reads again, limited to the
 * tenant's members: {@link tenantAIEntities}.
 *
 * Server-safe: no React, no window.
 *
 * @version 0.4.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  AI_FAQ,
  AI_FAQ_FEEDERS,
  AI_LIMITS,
  AI_PROBLEM_PHOTOS,
  AI_REPORT_KINDS,
  AI_REPORT_STATUSES,
  AI_RESULT_TYPES,
  AI_ROUTER_OUTCOMES,
  AI_STORAGE,
  AI_TASK_STATUSES,
  AI_TURN_KINDS,
  BotSettingsSchema,
  CHAT_RATINGS,
  defineEntity,
  EDITABLE,
  HIDDEN_STATUSES,
  REMOVED_STATUS,
  SERVER_ONLY,
  SERVER_ONLY_ACCESS,
  TECHNICAL_FIELD_NAMES,
  UUID_PATTERN,
  viewSchema,
} from '@donotdev/core';
import type { BusinessEntity, EntityAccessConfig, EntityField } from '@donotdev/core';

/** Longest bot id, capability name, account id and code stored. */
const NAME_MAX = 120;
/** Largest version, seq (9 digits). */
const COUNT_MAX = 999_999_999;

/** Select options of a field. Labels are the values: no screen renders these tables. */
const options = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

/**
 * A field shown to `visibility`: written by the server only (never in a form) unless `editable`
 * (`true`: created and edited; `EDITABLE.CREATE_ONLY`: written on create, read only after).
 */
const field = <
  T extends 'text' | 'textarea' | 'number' | 'map' | 'array' | 'timestamp' | 'boolean',
>(
  name: string,
  type: T,
  visibility: 'admin' | 'user' | 'guest',
  validation?: Record<string, unknown>,
  editable: boolean | typeof EDITABLE.CREATE_ONLY = false
) => ({
  name,
  label: name,
  type,
  visibility,
  editable,
  ...(validation ? { validation } : {}),
});

/** Text of 1 to `max` characters. */
const name = (key: string, visibility: 'admin' | 'user' | 'guest', required = true) =>
  field(key, 'text', visibility, {
    ...(required ? { required: true } : {}),
    minLength: 1,
    maxLength: NAME_MAX,
  });

/** Select written by the server only, unless `editable`. */
const select = (
  key: string,
  values: readonly string[],
  visibility: 'admin' | 'user' | 'guest',
  required = true,
  editable = false
) => ({
  name: key,
  label: key,
  type: 'select' as const,
  visibility,
  editable,
  validation: { ...(required ? { required: true } : {}), options: options(values) },
});

// =============================================================================
// Capabilities (ai_*)
// =============================================================================

/** The CRUD statuses the bot never serves (`HIDDEN_STATUSES`: draft, deleted), as an SQL list. */
const HIDDEN_STATUSES_SQL = HIDDEN_STATUSES.map((status) => `'${status}'`).join(', ');

/** A UUID as Postgres reads it (guards every `::uuid` cast of a client-echoed id). */
const UUID_SQL = `'${UUID_PATTERN}'`;

/**
 * The role guard of every server-only AI function: refuses any role but `service_role` from
 * INSIDE the function (never `REVOKE EXECUTE`: Postgres 17.6 crashes when `authenticated` calls a
 * function whose EXECUTE was revoked). Re-runnable; each entity's SQL carries it so any subset of
 * the entities can be generated alone.
 */
const AI_ASSERT_SERVICE_ROLE_SQL = `
CREATE OR REPLACE FUNCTION public.ai_assert_service_role()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF current_user IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'ai_* functions are reserved to service_role (current role: %)', current_user
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$fn$;
`;

/**
 * SQL of `ai_contexts` (`SECURITY INVOKER` functions, guarded: the server calls them with the
 * service role):
 *
 * - `ai_context_open(bot, requested, subject, idle_seconds)` → context id. The requested context
 *   is resumed when it is this bot's and the caller's, or adopted when it is a guest's still alive
 *   (idle under `idle_seconds`) and the caller is signed in: the context becomes the account's. Anything else (unknown, another account's, an expired guest's, not a UUID)
 *   gets a new context. One `UPDATE … RETURNING`: two tabs adopting at once cannot both win.
 * - `ai_context_check(bot, context, subject, idle_seconds)` → whether the context is this bot's,
 *   the caller's and alive (a guest's: idle under `idle_seconds`); touches it.
 * - The acted index (bot, subject, `acted_at`): a signed-in visitor's latest conversation they
 *   acted in, the one `ai/list` continues.
 */
const CONTEXTS_SQL = `${AI_ASSERT_SERVICE_ROLE_SQL}
CREATE OR REPLACE FUNCTION public.${AI_STORAGE.CONTEXT_OPEN}(p_bot text, p_requested text, p_subject text, p_idle_seconds integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.ai_assert_service_role();
  IF p_requested ~ ${UUID_SQL} THEN
    UPDATE public."${AI_STORAGE.CONTEXTS}" SET subject = p_subject, seen_at = clock_timestamp()
    WHERE id = p_requested::uuid
      AND bot = p_bot
      AND (subject = p_subject
        OR (subject IS NULL AND seen_at > clock_timestamp() - make_interval(secs => p_idle_seconds)))
    RETURNING id INTO v_id;
    IF FOUND THEN
      RETURN v_id::text;
    END IF;
  END IF;
  INSERT INTO public."${AI_STORAGE.CONTEXTS}" (bot, subject, seen_at)
  VALUES (p_bot, p_subject, clock_timestamp())
  RETURNING id INTO v_id;
  RETURN v_id::text;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.CONTEXT_CHECK}(p_bot text, p_context text, p_subject text, p_idle_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.ai_assert_service_role();
  IF p_context IS NULL OR p_context !~ ${UUID_SQL} THEN
    RETURN false;
  END IF;
  UPDATE public."${AI_STORAGE.CONTEXTS}" SET seen_at = clock_timestamp()
  WHERE id = p_context::uuid
    AND bot = p_bot
    AND subject IS NOT DISTINCT FROM p_subject
    AND (subject IS NOT NULL OR seen_at > clock_timestamp() - make_interval(secs => p_idle_seconds));
  RETURN FOUND;
END;
$fn$;

CREATE INDEX IF NOT EXISTS ${AI_STORAGE.CONTEXTS}_acted_idx
  ON public."${AI_STORAGE.CONTEXTS}" (bot, subject, acted_at DESC)
  WHERE acted_at IS NOT NULL;
`;

/**
 * A conversation context (`ai/list` issues it; every call checks it): the bot, its owner
 * (`subject`: the account, null for a guest) and when it was last used (a guest's expires after
 * `AI_LIMITS.GUEST_CONTEXT_IDLE_MS` idle) and when the visitor last acted in it (`actedAt`: a
 * press, a typed text or « New »; null: only opened). Its id is the context id, a server-made UUID
 * (high entropy: the guest's only proof). Server-only: the server uses the service role through
 * `ai_context_open` / `ai_context_check`.
 */
export const aiContextEntity = defineEntity({
  name: 'AIContext',
  collection: AI_STORAGE.CONTEXTS,
  fields: {
    bot: name('bot', 'admin'),
    subject: name('subject', 'admin', false),
    seenAt: field('seenAt', 'timestamp', 'admin', { required: true }),
    /** When the visitor last acted in it (`ai_turn_append`, « New »); null: only opened. */
    actedAt: field('actedAt', 'timestamp', 'admin'),
  },
  access: SERVER_ONLY_ACCESS,
  sql: CONTEXTS_SQL,
});

/**
 * The normalized form unanswered texts are grouped by (lower-cased, trimmed, inner spaces
 * collapsed), in SQL: one rule for the list and the handled flag (`unansweredKey` in
 * `@donotdev/functions` is its in-memory twin).
 */
const unansweredKeySql = (text: string) => `lower(btrim(regexp_replace(${text}, '\\s+', ' ', 'g')))`;

/**
 * SQL of `ai_turns`:
 *
 * - **Account deletion** keeps the turns and empties `created_by_id` (foreign key on delete set
 *   null, added once, `NOT VALID`).
 * - **Keys**: unique (`context_id`, `seq`); the owner index (account, bot, context) under the
 *   visitor's history; (bot, at) under the counts and the retention purge.
 * - **Router outcomes** (`AI_ROUTER_OUTCOMES`): `clarify` merged into `offtopic` (2026-12-14): the
 *   stored turns answered `clarify` (their `outcome` and `message.outcome`) are rewritten
 *   `offtopic`, once (idempotent: none left after).
 * - **`ai_turn_append(turn jsonb)`** → the turn's `seq`: the context's next number (the context
 *   row is locked first, so two calls of one conversation never take the same seq; the unique key
 *   refuses it anyway). A turn with a `message` is a message of the conversation, so the visitor
 *   acted: the context's `acted_at` moves to the turn's time; a test turn (`test`, the admin's
 *   test mode) never moves it. Guarded (service role).
 * - **Test turns** (`test` true: the admin's test mode) are logged like any turn and left out of
 *   every count and list below (`test IS NOT TRUE`: a row written before the column is live).
 * - **`ai_turn_stats(bot, since, until)`** → jsonb over the turns of [since, until): conversations,
 *   calls, routes, errors (calls not answered 200), ratings, calls (and errors) per capability,
 *   routes per router outcome. The admin function's `stats` calls it for the period and the previous one
 *   of equal length. Its first version (`(bot, since)`) is dropped: two overloads would make a
 *   call ambiguous. Guarded (service role).
 * - **`ai_turn_unanswered(bot, since, until, limit)`** → jsonb array: the visitor's texts the
 *   router answered `offtopic` in [since, until), grouped by the text normalized
 *   (lower-cased, trimmed, inner spaces collapsed) and the turn's language (the same text in two
 *   languages is two rows): its latest wording, count, last time, conversation and language;
 *   most frequent first, at most `limit`. Handled turns (`handled`) are left out: a new ask is a
 *   new turn, so a handled question comes back, counted from there. Served by the (bot, at)
 *   index. Guarded.
 * - **`ai_turn_unanswered_handled(bot, text, language)`** → integer: flags `handled` the bot's
 *   live `offtopic` turns of that language whose text has the normalized form of
 *   `text` and is not flagged yet (the admin function's `unansweredHandled`); returns how many. Guarded.
 * - **Conversations view** (`ai_conversations`): one row per context and owner over the live
 *   turns (`started_at`, `last_at`, `turns`, `routes`, `ratings_up`, `ratings_down`; the account's
 *   History and the admin's inbox read it; `texts`, last column: what the visitor typed and the
 *   bot's text replies, one per line, the inbox's text search `contains`), `security_invoker`: the turns' row-level security
 *   applies, so `authenticated` (granted `SELECT`, the console's `useReport`) reads it as it reads
 *   the turns (the admin only); `anon` is refused.
 * - `ai_conversation_list` (the inbox filters of the removed `conversations` built-in) is dropped:
 *   the console reads the view and the turns through the CRUD.
 */
const AI_TURNS_SQL = `${AI_ASSERT_SERVICE_ROLE_SQL}
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = '${AI_STORAGE.TURNS}_created_by_id_fkey'
      AND conrelid = '"${AI_STORAGE.TURNS}"'::regclass
  ) THEN
    ALTER TABLE "${AI_STORAGE.TURNS}"
      ADD CONSTRAINT "${AI_STORAGE.TURNS}_created_by_id_fkey"
      FOREIGN KEY (created_by_id) REFERENCES auth.users (id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ${AI_STORAGE.TURNS}_context_seq_idx
  ON public."${AI_STORAGE.TURNS}" (context_id, seq);

CREATE INDEX IF NOT EXISTS ${AI_STORAGE.TURNS}_owner_idx
  ON public."${AI_STORAGE.TURNS}" (created_by_id, bot, context_id)
  WHERE created_by_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ${AI_STORAGE.TURNS}_bot_at_idx
  ON public."${AI_STORAGE.TURNS}" (bot, at);

-- the router's clarify outcome merged into offtopic (2026-12-14): stored turns follow
UPDATE public."${AI_STORAGE.TURNS}"
SET outcome = 'offtopic',
  message = CASE WHEN message->>'outcome' = 'clarify' THEN jsonb_set(message, '{outcome}', '"offtopic"') ELSE message END
WHERE outcome = 'clarify';

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.TURN_APPEND}(p_turn jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_context text := p_turn->>'contextId';
  v_message jsonb := nullif(p_turn->'message', 'null'::jsonb);
  v_test boolean := coalesce((p_turn->>'test')::boolean, false);
  v_seq integer;
BEGIN
  PERFORM public.ai_assert_service_role();
  PERFORM 1 FROM public."${AI_STORAGE.CONTEXTS}" WHERE id = v_context::uuid FOR UPDATE;
  SELECT coalesce(max(seq), 0) + 1 INTO v_seq
  FROM public."${AI_STORAGE.TURNS}" WHERE context_id = v_context;
  INSERT INTO public."${AI_STORAGE.TURNS}" (
    bot, context_id, seq, at, kind, capability, created_by_id, actor, language,
    http_status, result_type, code, outcome, text, reply, message, test
  ) VALUES (
    p_turn->>'bot', v_context, v_seq, (p_turn->>'at')::timestamptz, p_turn->>'kind',
    p_turn->>'capability', (p_turn->>'sub')::uuid, p_turn->>'actor', p_turn->>'language',
    (p_turn->>'status')::numeric, p_turn->>'resultType', p_turn->>'code',
    p_turn->>'outcome', p_turn->>'text', p_turn->>'reply', v_message, v_test
  );
  IF v_message IS NOT NULL AND NOT v_test THEN
    UPDATE public."${AI_STORAGE.CONTEXTS}" SET acted_at = (p_turn->>'at')::timestamptz
    WHERE id = v_context::uuid;
  END IF;
  RETURN v_seq;
END;
$fn$;

-- why: dropped first, a replace cannot change a column's type
DROP VIEW IF EXISTS public."${AI_STORAGE.CONVERSATIONS}";
CREATE VIEW public."${AI_STORAGE.CONVERSATIONS}" WITH (security_invoker = true) AS
SELECT
  t.context_id,
  t.bot,
  t.created_by_id,
  min(t.at) AS started_at,
  max(t.at) AS last_at,
  count(*) AS turns,
  count(*) FILTER (WHERE t.kind = 'route') AS routes,
  count(*) FILTER (WHERE t.rating = 'up') AS ratings_up,
  count(*) FILTER (WHERE t.rating = 'down') AS ratings_down,
  coalesce(jsonb_agg(DISTINCT t.capability) FILTER (WHERE t.capability IS NOT NULL), '[]'::jsonb) AS capabilities,
  coalesce(jsonb_agg(DISTINCT t.outcome) FILTER (WHERE t.outcome IS NOT NULL), '[]'::jsonb) AS outcomes,
  (SELECT count(*) FROM public."${AI_STORAGE.REPORTS}" r
    WHERE r.bot = t.bot AND r.context_id = t.context_id) AS reports,
  coalesce(string_agg(concat_ws(chr(10), t.text, t.reply), chr(10))
    FILTER (WHERE t.text IS NOT NULL OR t.reply IS NOT NULL), '') AS texts
FROM public."${AI_STORAGE.TURNS}" t
WHERE t.test IS NOT TRUE
GROUP BY t.context_id, t.bot, t.created_by_id;

REVOKE ALL ON public."${AI_STORAGE.CONVERSATIONS}" FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public."${AI_STORAGE.CONVERSATIONS}" TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.${AI_STORAGE.TURN_STATS}(text, timestamptz);

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.TURN_STATS}(p_bot text, p_since timestamptz, p_until timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.ai_assert_service_role();
  RETURN (
    WITH t AS (
      SELECT * FROM public."${AI_STORAGE.TURNS}"
      WHERE bot = p_bot AND at >= p_since AND at < p_until AND test IS NOT TRUE
    )
    SELECT jsonb_build_object(
      'conversations', (SELECT count(DISTINCT context_id) FROM t),
      'calls', (SELECT count(*) FROM t WHERE kind = 'call'),
      'routes', (SELECT count(*) FROM t WHERE kind = 'route'),
      'errors', (SELECT count(*) FROM t WHERE kind = 'call' AND http_status <> 200),
      'ratingsUp', (SELECT count(*) FROM t WHERE rating = 'up'),
      'ratingsDown', (SELECT count(*) FROM t WHERE rating = 'down'),
      'capabilities', coalesce((
        SELECT jsonb_agg(jsonb_build_object('capability', c.capability, 'calls', c.calls, 'errors', c.errors) ORDER BY c.calls DESC)
        FROM (
          SELECT capability, count(*) AS calls, count(*) FILTER (WHERE http_status <> 200) AS errors
          FROM t WHERE kind = 'call' GROUP BY capability
        ) c
      ), '[]'::jsonb),
      'outcomes', coalesce((
        SELECT jsonb_agg(jsonb_build_object('outcome', o.outcome, 'count', o.n) ORDER BY o.n DESC)
        FROM (SELECT outcome, count(*) AS n FROM t WHERE outcome IS NOT NULL GROUP BY outcome) o
      ), '[]'::jsonb)
    )
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.TURN_UNANSWERED}(p_bot text, p_since timestamptz, p_until timestamptz, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.ai_assert_service_role();
  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'text', u.text, 'count', u.n, 'lastAt', u.last_at, 'contextId', u.context_id, 'language', u.language
      )
      ORDER BY u.n DESC, u.last_at DESC, u.key, u.language
    )
    FROM (
      SELECT
        ${unansweredKeySql('t.text')} AS key,
        count(*) AS n,
        max(t.at) AS last_at,
        (array_agg(t.text ORDER BY t.at DESC))[1] AS text,
        (array_agg(t.context_id ORDER BY t.at DESC))[1] AS context_id,
        t.language AS language
      FROM public."${AI_STORAGE.TURNS}" t
      WHERE t.bot = p_bot AND t.at >= p_since AND t.at < p_until AND t.test IS NOT TRUE
        AND t.kind = 'route' AND t.outcome = 'offtopic' AND t.handled IS NOT TRUE
        AND t.text IS NOT NULL AND btrim(t.text) <> ''
      GROUP BY 1, t.language
      ORDER BY n DESC, last_at DESC, key, t.language
      LIMIT p_limit
    ) u
  ), '[]'::jsonb);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.TURN_UNANSWERED_HANDLED}(p_bot text, p_text text, p_language text)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_count integer;
BEGIN
  PERFORM public.ai_assert_service_role();
  UPDATE public."${AI_STORAGE.TURNS}" t SET handled = true
  WHERE t.bot = p_bot AND t.language = p_language AND t.test IS NOT TRUE
    AND t.kind = 'route' AND t.outcome = 'offtopic' AND t.handled IS NOT TRUE
    AND ${unansweredKeySql('t.text')} = ${unansweredKeySql('p_text')};
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$fn$;

DROP FUNCTION IF EXISTS public.ai_conversation_list(text, jsonb, timestamptz, text, integer);
`;

/**
 * One logged exchange of the capabilities (`AITurn`): a call (capability, HTTP status, result type
 * or error code) or a routed typed text (the capability or router outcome), with what the visitor
 * said (`text`), what the bot answered (`reply`) and what the server sent back (`message`).
 * Written by the server only (`ai_turn_append`, which numbers it in its context); admins read it
 * through its CRUD (read only), `conversation` and the admin function's `stats`, a signed-in
 * visitor their own through `history` and `ai/list` (their conversation rebuilt from `message`). The agent acting for the user is `actor`. `test`:
 * an admin's test turn (test mode), kept out of the stats, the unanswered texts, the inbox and
 * History. `handled`: an unanswered question's turn an admin marked handled, out of the unanswered
 * texts.
 */
export const aiTurnEntity = defineEntity({
  name: 'AITurn',
  collection: AI_STORAGE.TURNS,
  defaultSort: { field: 'at', direction: 'desc' },
  listFields: ['at', 'kind', 'capability', 'outcome'],
  fields: {
    bot: name('bot', 'user'),
    contextId: field('contextId', 'text', 'user', { required: true, pattern: UUID_PATTERN }),
    seq: field('seq', 'number', 'user', { required: true, min: 1, max: COUNT_MAX }),
    at: field('at', 'timestamp', 'user', { required: true }),
    kind: select('kind', AI_TURN_KINDS, 'user'),
    capability: name('capability', 'user', false),
    actor: name('actor', 'admin', false),
    language: field('language', 'text', 'user', { minLength: 2, maxLength: 35 }),
    httpStatus: field('httpStatus', 'number', 'admin', { required: true, min: 100, max: 599 }),
    resultType: select('resultType', AI_RESULT_TYPES, 'user', false),
    code: name('code', 'admin', false),
    outcome: select('outcome', AI_ROUTER_OUTCOMES, 'user', false),
    /** The caller's 👍 / 👎 on this turn (built-in `rate`). */
    rating: select('rating', CHAT_RATINGS, 'user', false),
    /** What the visitor said: the typed text, or the pressed button's label. */
    text: field('text', 'textarea', 'user'),
    /** What the bot answered in words. */
    reply: field('reply', 'textarea', 'user'),
    /**
     * What the server sent back, as sent (`ChatTurnMessage`: a call's result or error body, a
     * route's result); null for the widget's own calls (a rating, reading History).
     */
    message: field('message', 'map', 'user'),
    /** An admin's test turn (test mode): out of every count and list; null or false: a live turn. */
    test: field('test', 'boolean', 'admin'),
    /**
     * An unanswered question's turn an admin marked handled (`unansweredHandled`): out of the
     * unanswered list; null or false: not handled.
     */
    handled: field('handled', 'boolean', 'admin'),
  },
  access: { create: SERVER_ONLY, read: 'admin', update: SERVER_ONLY, delete: SERVER_ONLY },
  sql: AI_TURNS_SQL,
});

/** A whole number of the view (counts). */
const COUNT_COLUMN = { type: 'number', validation: { required: true, min: 0 } } as const;

/**
 * Read schema of the `ai_conversations` view (`AI_STORAGE.CONVERSATIONS`, SQL above): one row per
 * conversation, test turns left out, read with `useReport` (admins only: `security_invoker`
 * applies the turns' and reports' policies). `createdById`: the visitor's account, null for a
 * guest. What the inbox filters on, each a where clause of the one read: `capabilities` (the
 * capabilities its turns ran or routed to, `array-contains`), `outcomes` (the router outcomes of
 * its typed texts, `array-contains`), `reports` (its reports, `> 0` / `== 0`), `texts` (what the
 * visitor typed and the bot's text replies, one per line: the text search, `contains`; hidden,
 * never read: filtered on only).
 */
export const aiConversationView = viewSchema(AI_STORAGE.CONVERSATIONS, {
  contextId: { type: 'text', validation: { required: true } },
  bot: { type: 'text', validation: { required: true } },
  createdById: { type: 'text' },
  startedAt: { type: 'timestamp', validation: { required: true } },
  lastAt: { type: 'timestamp', validation: { required: true } },
  turns: COUNT_COLUMN,
  routes: COUNT_COLUMN,
  ratingsUp: COUNT_COLUMN,
  ratingsDown: COUNT_COLUMN,
  capabilities: { type: 'multiselect' },
  outcomes: { type: 'multiselect' },
  reports: COUNT_COLUMN,
  texts: { type: 'text', visibility: 'hidden' },
});

/**
 * An approval task (`AITask`): a manual-approval capability's validated input waiting for an
 * approver. Its id is the task id; `taskStatus` moves by compare-and-set only (the server's
 * `UPDATE … WHERE task_status = <from>`); past `expiresAt` a `working` task reads as `failed`.
 * Written by the server only: the admin reads the tasks waiting for approval through its CRUD
 * (`taskStatus` `working`, `expiresAt` ahead) and settles them through the admin function's
 * `approve` / `refuse`.
 */
export const aiTaskEntity = defineEntity({
  name: 'AITask',
  collection: AI_STORAGE.TASKS,
  fields: {
    bot: name('bot', 'admin'),
    capability: name('capability', 'admin'),
    contextId: field('contextId', 'text', 'admin', { required: true, pattern: UUID_PATTERN }),
    requester: field('requester', 'map', 'admin', { required: true }),
    input: field('input', 'map', 'admin', { required: true }),
    language: field('language', 'text', 'admin', { required: true, minLength: 2, maxLength: 35 }),
    taskStatus: select('taskStatus', AI_TASK_STATUSES, 'admin'),
    expiresAt: field('expiresAt', 'timestamp', 'admin', { required: true }),
  },
  access: { create: SERVER_ONLY, read: 'admin', update: SERVER_ONLY, delete: SERVER_ONLY },
});

/**
 * SQL of `ai_bots`:
 *
 * - The daily purge (pg_cron `ai-turns-retention`, 02:15 UTC, the framework's cleanup jobs
 *   pattern) of the turns older than their bot's published `retentionDays`; a bot without one
 *   keeps its turns. Re-runnable (`cron.schedule` replaces a job of the same name).
 * - `ai_bot_draft_edit` (the merged draft edits of the removed `botSettingsSave`) is dropped: the
 *   admin writes the draft through the CRUD, two admins at once caught by its stale-write check.
 */
const BOTS_SQL = `${AI_ASSERT_SERVICE_ROLE_SQL}
CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.schedule(
  'ai-turns-retention',
  '15 2 * * *',
  $cron$DELETE FROM public."${AI_STORAGE.TURNS}" t
    USING public."${AI_STORAGE.BOTS}" b
    WHERE b.bot = t.bot
      AND jsonb_typeof(b.published->'retentionDays') = 'number'
      AND t.at < now() - make_interval(days => (b.published->>'retentionDays')::integer)$cron$
);

DROP FUNCTION IF EXISTS public.ai_bot_draft_edit(text, jsonb, jsonb, jsonb);
`;

/**
 * SQL of `ai_bot_versions` (guarded, the server calls it with the service role):
 *
 * - The bot index (bot, `published_at` desc, id): the history list, newest first, and the cap.
 * - **`ai_bot_publish(bot, settings, note, author, at)`** → the new version's id. ONE transaction:
 *   the bot's `published` becomes `settings` (the draft the server checked; a bot never edited
 *   gets its row, `settings` as draft too), the version row is inserted, and the bot's versions
 *   past the last `AI_LIMITS.BOT_VERSIONS_KEPT` are deleted. The bot row's update locks it, so two
 *   publishes of one bot run one after the other (the cap counts right).
 */
const BOT_VERSIONS_SQL = `${AI_ASSERT_SERVICE_ROLE_SQL}
CREATE INDEX IF NOT EXISTS ${AI_STORAGE.BOT_VERSIONS}_bot_idx
  ON public."${AI_STORAGE.BOT_VERSIONS}" (bot, published_at DESC, id);

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.BOT_PUBLISH}(p_bot text, p_settings jsonb, p_note text, p_author text, p_at timestamptz)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.ai_assert_service_role();
  UPDATE public."${AI_STORAGE.BOTS}" SET published = p_settings, published_at = p_at
  WHERE bot = p_bot;
  IF NOT FOUND THEN
    INSERT INTO public."${AI_STORAGE.BOTS}" (bot, draft, published, published_at)
    VALUES (p_bot, p_settings, p_settings, p_at);
  END IF;
  INSERT INTO public."${AI_STORAGE.BOT_VERSIONS}" (bot, settings, note, author, published_at)
  VALUES (p_bot, p_settings, p_note, p_author, p_at)
  RETURNING id INTO v_id;
  DELETE FROM public."${AI_STORAGE.BOT_VERSIONS}" v
  WHERE v.bot = p_bot
    AND v.id NOT IN (
      SELECT k.id FROM public."${AI_STORAGE.BOT_VERSIONS}" k
      WHERE k.bot = p_bot
      ORDER BY k.published_at DESC, k.id
      LIMIT ${AI_LIMITS.BOT_VERSIONS_KEPT}
    );
  RETURN v_id::text;
END;
$fn$;
`;

/**
 * One publish of a bot's settings (`AIBotVersion`): the settings as published, the editor's note
 * ("what changed?"), who published (`author`: the account, null for a caller without one; the
 * history shows the date and the note, no author name) and when. Written only by `ai_bot_publish`, with the publish itself; the last
 * `AI_LIMITS.BOT_VERSIONS_KEPT` per bot are kept. Written by the server only: admins read the
 * history through its CRUD (read only) and copy a version into the draft through the admin
 * function's `botSettingsRestore` (never published by it). Dropping the table does not touch the
 * live bot (`ai_bots`).
 */
export const aiBotVersionEntity = defineEntity({
  name: 'AIBotVersion',
  collection: AI_STORAGE.BOT_VERSIONS,
  defaultSort: { field: 'publishedAt', direction: 'desc' },
  listFields: ['publishedAt', 'note'],
  fields: {
    bot: name('bot', 'admin'),
    settings: field('settings', 'map', 'admin', { required: true }),
    note: field('note', 'textarea', 'admin', {
      required: true,
      minLength: 1,
      maxLength: AI_LIMITS.VERSION_NOTE_MAX,
    }),
    author: name('author', 'admin', false),
    publishedAt: field('publishedAt', 'timestamp', 'admin', { required: true }),
  },
  access: { create: SERVER_ONLY, read: 'admin', update: SERVER_ONLY, delete: SERVER_ONLY },
  sql: BOT_VERSIONS_SQL,
});

/**
 * A bot's settings (`BotSettings`: capabilities turned off, approval mode per capability, text
 * overrides per language, turn retention, the welcome buttons per variant id and the scope
 * buttons replacing the code's): the editor's `draft`, and `published`, what the server
 * applies (the checked draft, written with its version by `ai_bot_publish`). One row per bot.
 * Admins create it and edit the `draft` through its CRUD (the console: labels, buttons, options,
 * capability modes, script; two admins at once caught by the CRUD's stale-write check; each
 * save checked whole against `BotSettingsSchema`, `@donotdev/core`, the field's
 * `validation.schema`);
 * `published` is written by the server only, through the admin function's `botSettingsPublish`
 * (which checks the draft whole first; `botSettingsRestore` fills the draft from a version); the
 * server reads `published` (no row, or never published: everything on, automatic approval, no
 * overrides, turns kept).
 */
export const aiBotEntity = defineEntity({
  name: 'AIBot',
  collection: AI_STORAGE.BOTS,
  fields: {
    bot: field('bot', 'text', 'admin', { required: true, minLength: 1, maxLength: NAME_MAX }, EDITABLE.CREATE_ONLY),
    draft: field('draft', 'map', 'admin', { required: true, schema: BotSettingsSchema }, true),
    published: field('published', 'map', 'admin', { schema: BotSettingsSchema }),
    publishedAt: field('publishedAt', 'timestamp', 'admin'),
  },
  uniqueKeys: [{ fields: ['bot'] }],
  access: { create: 'admin', read: 'admin', update: 'admin', delete: SERVER_ONLY },
  sql: BOTS_SQL,
});

/**
 * SQL of `ai_faq_entries` (guarded functions, the server calls them with the service role):
 *
 * - `feeder` defaults to `editor` (an admin's entry, its CRUD); one row per bot, language and key
 *   among the rows not deleted (partial unique index: a deleted entry's key can be created again;
 *   the sync's `ON CONFLICT` target). Its first, plain form is dropped.
 * - Served rows: the bot reads live entries only, never a draft or a deleted one (the CRUD's
 *   statuses: `HIDDEN_STATUSES`).
 * - `ai_faq_read(bot, language, permissions, key, limit)` → the live entries whose `permission` is
 *   null or one of `permissions` (the caller's, resolved on the server): content filtered in SQL,
 *   a row the caller may not read never leaves the database (V2 section 3).
 * - `ai_faq_sync(bot, feeder, rows)` → `{ written, unchanged, deleted }`: replaces one feeder's
 *   whole set in one transaction (rows of that feeder missing from `rows` deleted, new ones
 *   inserted, changed hashes updated); refuses a row whose identity belongs to another feeder's
 *   entry not deleted.
 * - Fed rows (`feeder` not `editor`): their content is the feeder's, the next crawl would
 *   overwrite an edit, so an API role (`anon`, `authenticated`: the CRUD) may change their status
 *   only (delete them); trigger `ai_faq_entries_fed_guard` (`ai_faq_fed_guard`) refuses any other
 *   change (`insufficient_privilege`). Server roles (the sync) are trusted.
 * - `ai_faq_save` (the merged saves of the removed `faqEntrySave`) is dropped: the admin writes
 *   entries through the CRUD.
 */
const FAQ_SQL = `${AI_ASSERT_SERVICE_ROLE_SQL}
ALTER TABLE public."${AI_STORAGE.FAQ}" ALTER COLUMN feeder SET DEFAULT 'editor';

DROP INDEX IF EXISTS public.${AI_STORAGE.FAQ}_identity_idx;

CREATE UNIQUE INDEX IF NOT EXISTS ${AI_STORAGE.FAQ}_live_identity_idx
  ON public."${AI_STORAGE.FAQ}" (bot, language, key)
  WHERE status <> '${REMOVED_STATUS}';

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.FAQ_READ}(p_bot text, p_language text, p_permissions text[], p_key text, p_limit integer)
RETURNS TABLE (key text, question text, answer text, actions jsonb)
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.ai_assert_service_role();
  RETURN QUERY
  SELECT e.key, e.question, e.answer, coalesce(e.actions, '[]'::jsonb)
  FROM public."${AI_STORAGE.FAQ}" e
  WHERE e.bot = p_bot
    AND e.language = p_language
    AND e.status NOT IN (${HIDDEN_STATUSES_SQL})
    AND (e.permission IS NULL OR e.permission = ANY (p_permissions))
    AND (p_key IS NULL OR e.key = p_key)
  ORDER BY e.key
  LIMIT p_limit;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.${AI_STORAGE.FAQ_SYNC}(p_bot text, p_feeder text, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_written integer;
  v_deleted integer;
BEGIN
  PERFORM public.ai_assert_service_role();
  IF p_feeder IS DISTINCT FROM 'crawl' THEN
    RAISE EXCEPTION 'ai_faq_sync: feeder % is not crawl', p_feeder;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."${AI_STORAGE.FAQ}" e
    JOIN jsonb_to_recordset(p_rows) AS r(language text, key text)
      ON e.language = r.language AND e.key = r.key
    WHERE e.bot = p_bot AND e.feeder IS DISTINCT FROM p_feeder AND e.status <> '${REMOVED_STATUS}'
  ) THEN
    RAISE EXCEPTION 'ai_faq_sync: an entry key of % belongs to another feeder', p_feeder
      USING ERRCODE = 'unique_violation';
  END IF;
  WITH gone AS (
    DELETE FROM public."${AI_STORAGE.FAQ}" e
    WHERE e.bot = p_bot AND e.feeder = p_feeder
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_rows) AS r(language text, key text)
        WHERE r.language = e.language AND r.key = e.key
      )
    RETURNING 1
  )
  SELECT count(*) INTO v_deleted FROM gone;
  WITH written AS (
    INSERT INTO public."${AI_STORAGE.FAQ}" AS e
      (bot, feeder, language, key, question, answer, permission, actions, source, hash)
    SELECT p_bot, p_feeder, r.language, r.key, r.question, r.answer, r.permission,
      coalesce(r.actions, '[]'::jsonb), r.source, r.hash
    FROM jsonb_to_recordset(p_rows) AS r(language text, key text, question text, answer text,
      permission text, actions jsonb, source text, hash text)
    ON CONFLICT (bot, language, key) WHERE status <> '${REMOVED_STATUS}' DO UPDATE
      SET question = EXCLUDED.question, answer = EXCLUDED.answer, permission = EXCLUDED.permission,
          actions = EXCLUDED.actions, source = EXCLUDED.source, hash = EXCLUDED.hash
      WHERE e.hash IS DISTINCT FROM EXCLUDED.hash
    RETURNING 1
  )
  SELECT count(*) INTO v_written FROM written;
  RETURN jsonb_build_object(
    'written', v_written,
    'unchanged', jsonb_array_length(p_rows) - v_written,
    'deleted', v_deleted
  );
END;
$fn$;

DROP FUNCTION IF EXISTS public.ai_faq_save(text, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.ai_faq_fed_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR OLD.feeder = 'editor' THEN
    RETURN NEW;
  END IF;
  IF (NEW.bot, NEW.language, NEW.key, NEW.question, NEW.answer, NEW.permission, NEW.actions,
      NEW.feeder, NEW.source, NEW.hash)
     IS DISTINCT FROM
     (OLD.bot, OLD.language, OLD.key, OLD.question, OLD.answer, OLD.permission, OLD.actions,
      OLD.feeder, OLD.source, OLD.hash) THEN
    RAISE EXCEPTION '${AI_STORAGE.FAQ}_fed: the % feeder writes this entry; only its status changes', OLD.feeder
      USING ERRCODE = 'insufficient_privilege',
        HINT = 'Its next run would overwrite the edit: change the source, or delete the entry.';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS ${AI_STORAGE.FAQ}_fed_guard ON public."${AI_STORAGE.FAQ}";
CREATE TRIGGER ${AI_STORAGE.FAQ}_fed_guard
  BEFORE UPDATE ON public."${AI_STORAGE.FAQ}"
  FOR EACH ROW EXECUTE FUNCTION public.ai_faq_fed_guard();
`;

/** The entry's texts, shared with the `faqEntries` capability (the console's Script section lists and edits these rows). */
const FAQ_LABELS = 'ai:capability.faqEntries.output.entries.fields';
const faqLabel = (key: string) => `${FAQ_LABELS}.${key}.title`;

/**
 * A faq entry (`FaqRow`): a question, its answer and follow-up actions (other entries,
 * capabilities: a guided tour), per bot and language, readable by callers holding `permission`
 * (null: everyone). Written by its feeder: the editor (admins, through its CRUD: create, update,
 * delete), or the admin function's `faqSync` (`crawl`, `ai_faq_sync`; the admin may delete a crawled
 * entry, never change it). The `faq` built-in reads the live ones through `ai_faq_read`, filtered
 * on the caller's permissions.
 */
export const aiFaqEntryEntity = defineEntity({
  name: 'AIFaqEntry',
  collection: AI_STORAGE.FAQ,
  listFields: ['language', 'key', 'question', 'permission', 'feeder'],
  fields: {
    bot: field('bot', 'text', 'admin', { required: true, minLength: 1, maxLength: NAME_MAX }, true),
    feeder: {
      ...select('feeder', AI_FAQ_FEEDERS, 'admin', false),
      label: faqLabel('feeder'),
      validation: { options: AI_FAQ_FEEDERS.map((value) => ({ value, label: `${FAQ_LABELS}.feeder.options.${value}` })) },
    },
    language: { ...field('language', 'text', 'admin', { required: true, minLength: 2, maxLength: 35 }, true), label: faqLabel('language') },
    key: { ...field('key', 'text', 'admin', { required: true, minLength: 1, maxLength: AI_FAQ.KEY_MAX }, true), label: faqLabel('key') },
    question: { ...field('question', 'text', 'admin', { required: true, minLength: 1, maxLength: AI_FAQ.QUESTION_MAX }, true), label: faqLabel('question') },
    answer: { ...field('answer', 'textarea', 'admin', { required: true, minLength: 1, maxLength: AI_FAQ.ANSWER_MAX }, true), label: faqLabel('answer') },
    permission: { ...field('permission', 'text', 'admin', { minLength: 1, maxLength: NAME_MAX }, true), label: faqLabel('permission') },
    actions: { ...field('actions', 'array', 'admin', undefined, true), label: faqLabel('actions') },
    source: { ...field('source', 'text', 'admin', { minLength: 1, maxLength: AI_FAQ.SOURCE_MAX }), label: faqLabel('source') },
    hash: field('hash', 'text', 'admin', { minLength: 64, maxLength: 64 }),
  },
  access: { create: 'admin', read: 'admin', update: 'admin', delete: 'admin' },
  sql: FAQ_SQL,
});

/** SQL of `ai_reports`: the conversation index (bot, `context_id`): a conversation's reports. */
const REPORTS_SQL = `
CREATE INDEX IF NOT EXISTS ${AI_STORAGE.REPORTS}_context_idx
  ON public."${AI_STORAGE.REPORTS}" (bot, context_id);
`;

/**
 * A report (`AIReport`) filed by the built-ins `contact` (form), `problem` and `bug`: who sent it
 * (`subject`, null for a guest; the context), the visitor's text and what the built-in collected
 * (e-mail, purchase with its title and items as they read then, reason, page, app version; `problem`'s photos: private files under
 * `ai_reports/<account>/` in the private bucket, so only admins read them, through signed URLs). The built-ins file it; admins read it and set its
 * `reportStatus` through its CRUD, and answer
 * through the admin function's `reportReply` (mails the reply and records it: `reply`,
 * `repliedAt` are the server's).
 */
export const aiReportEntity = defineEntity({
  name: 'AIReport',
  collection: AI_STORAGE.REPORTS,
  defaultSort: { field: 'createdAt', direction: 'desc' },
  listFields: ['kind', 'reportStatus', 'email', 'purchaseTitle'],
  fields: {
    bot: name('bot', 'admin'),
    kind: select('kind', AI_REPORT_KINDS, 'admin'),
    contextId: field('contextId', 'text', 'admin', { required: true, pattern: UUID_PATTERN }),
    subject: name('subject', 'admin', false),
    language: field('language', 'text', 'admin', { required: true, minLength: 2, maxLength: 35 }),
    email: field('email', 'text', 'admin', { minLength: 3, maxLength: 320 }),
    text: field('text', 'textarea', 'admin', { required: true, minLength: 1, maxLength: AI_LIMITS.REPORT_TEXT_MAX }),
    purchase: field('purchase', 'text', 'admin', { minLength: 1, maxLength: 200 }),
    purchaseTitle: field('purchaseTitle', 'text', 'admin', { minLength: 1, maxLength: 200 }),
    items: field('items', 'textarea', 'admin'),
    // the app's own names (`problem({ reasons })`): text, not a select
    reason: field('reason', 'text', 'admin', { minLength: 1, maxLength: 64 }),
    photos: {
      name: 'photos',
      label: 'photos',
      type: 'files' as const,
      visibility: 'admin' as const,
      editable: false,
      options: {
        fieldSpecific: {
          private: true,
          accept: AI_PROBLEM_PHOTOS.accept.join(','),
          maxSize: AI_PROBLEM_PHOTOS.maxSize,
        },
      },
    },
    page: field('page', 'text', 'admin', { minLength: 1, maxLength: AI_LIMITS.PAGE_MAX }),
    appVersion: field('appVersion', 'text', 'admin', { minLength: 1, maxLength: 64 }),
    reportStatus: select('reportStatus', AI_REPORT_STATUSES, 'admin', true, true),
    reply: field('reply', 'textarea', 'admin', { minLength: 1, maxLength: AI_LIMITS.REPORT_TEXT_MAX }),
    repliedAt: field('repliedAt', 'timestamp', 'admin'),
  },
  access: { create: SERVER_ONLY, read: 'admin', update: 'admin', delete: SERVER_ONLY },
  sql: REPORTS_SQL,
});

/**
 * The entities the admin console reads and writes, by export name: the framework's own, for the
 * app's admins. {@link tenantAIEntities} gives the same ones for an app with one bot per tenant.
 */
export const aiConsoleEntities = {
  aiTurnEntity,
  aiTaskEntity,
  aiBotEntity,
  aiBotVersionEntity,
  aiFaqEntryEntity,
  aiReportEntity,
};

/** The entities of the admin console ({@link aiConsoleEntities}, {@link tenantAIEntities}). */
export type AIConsoleEntities = typeof aiConsoleEntities;

/** An operation's audience in a tenant app: what admins may do, the tenant's members may too. */
const tenantAudience = <A extends EntityAccessConfig[keyof EntityAccessConfig]>(audience: A): A | { tenantRole: true } =>
  audience === 'admin' ? { tenantRole: true } : audience;

/** `entity` with its rows limited to their tenant (`bot`) and open to its members. */
function tenantEntity<E extends BusinessEntity>(entity: E, provider: string, sql = ''): E {
  const technical: ReadonlySet<string> = new Set(TECHNICAL_FIELD_NAMES);
  const { access = {} } = entity;
  const defined = defineEntity({
    ...entity,
    scope: { field: 'bot', provider },
    fields: Object.fromEntries(
      Object.entries(entity.fields as Record<string, EntityField>)
        .filter(([key]) => !technical.has(key))
        // a column grant; which rows is the access below
        .map(([key, own]) => [key, own.visibility === 'admin' ? { ...own, visibility: 'user' } : own])
    ),
    access: {
      create: tenantAudience(access.create),
      read: tenantAudience(access.read),
      update: tenantAudience(access.update),
      delete: tenantAudience(access.delete),
    },
    sql: `${entity.sql ?? ''}${sql}`,
  });
  // why: the same fields and values, so the same rows; only who reads them changes, which the
  // literal type of the framework's own entity does not follow
  return defined as unknown as E;
}

/**
 * The console's entities for an app with one bot per tenant, the bot's id being the tenant's
 * (`createTenantAIFunction`): each row belongs to its bot's tenant, the tenant's members
 * (`dndev_memberships`) do on their own rows what the app's admins do on all of them. The app
 * exports them from its `entities/` (they replace the framework's in `dn generate sql` and in its
 * `crud` function) and gives them to the console (`ChatbotConsoleTemplate`, `entities`).
 *
 * @param options - `provider`: the app's scope provider giving the open tenant's id
 *   (`registerScopeProvider`)
 * @returns The entities, by the framework's export names
 *
 * @example
 * ```typescript
 * // entities/ai.ts
 * import { tenantAIEntities } from '@donotdev/ai/entities';
 *
 * export const { aiTurnEntity, aiTaskEntity, aiBotEntity, aiBotVersionEntity, aiFaqEntryEntity, aiReportEntity } =
 *   tenantAIEntities({ provider: 'tenant' });
 * ```
 */
export function tenantAIEntities({ provider }: { provider: string }): AIConsoleEntities {
  return {
    aiTurnEntity: tenantEntity(
      aiTurnEntity,
      provider,
      // the conversations view reads the visitor's account with its caller's rights
      `\nGRANT SELECT (created_by_id) ON public."${AI_STORAGE.TURNS}" TO dndev_user;\n`
    ),
    aiTaskEntity: tenantEntity(aiTaskEntity, provider),
    aiBotEntity: tenantEntity(aiBotEntity, provider),
    aiBotVersionEntity: tenantEntity(aiBotVersionEntity, provider),
    aiFaqEntryEntity: tenantEntity(aiFaqEntryEntity, provider),
    aiReportEntity: tenantEntity(aiReportEntity, provider),
  };
}
