// packages/features/ai/src/entities/__tests__/chatbotTurnEntity.test.ts
// The turns entity's own SQL (`Entity.sql`, emitted by `dn generate sql` after the table and its
// generated policies): deleting an account keeps its turns and empties `created_by_id` (foreign
// key to auth.users, on delete set null). Re-runnable: the constraint is added only when missing,
// NOT VALID (turns of accounts deleted earlier do not block it); no statement touches existing
// rows. Turns are deleted by admins only: no visitor delete policy. Signed-in conversations: an
// owner index, the view `chatbot_conversations` (one row per conversation, the caller's rights)
// and the sign-in claim function (SECURITY DEFINER, service_role only, guest turns of one
// conversation, refused when a turn belongs to another account).

import { describe, expect, it } from 'vitest';

import { chatbotTurnEntity } from '../index';

const sql = chatbotTurnEntity.sql ?? '';

describe('chatbotTurnEntity sql', () => {
  it('account deletion cuts the link: foreign key on delete set null, added once, NOT VALID', () => {
    expect(sql).toMatch(
      /IF NOT EXISTS \(\s+SELECT 1 FROM pg_constraint\s+WHERE conname = 'chatbot_turns_created_by_id_fkey'/
    );
    expect(sql).toContain(`AND conrelid = '"chatbot_turns"'::regclass`);
    expect(sql).toMatch(
      /ADD CONSTRAINT "chatbot_turns_created_by_id_fkey"\s+FOREIGN KEY \(created_by_id\) REFERENCES auth\.users \(id\) ON DELETE SET NULL NOT VALID;/
    );
    expect(sql).not.toMatch(/CASCADE/i);
  });

  /** The SQL outside the claim function's body (the only statement that writes rows). */
  const outsideClaim = sql.replace(/AS \$fn\$[\s\S]*?\$fn\$;/, '');
  const claimBody = sql.match(/AS \$fn\$([\s\S]*?)\$fn\$;/)?.[1] ?? '';

  it('touches no existing row and adds no policy: turns are kept, deleted by admins only', () => {
    expect(claimBody).not.toBe('');
    expect(outsideClaim).not.toMatch(/DELETE FROM|UPDATE\s+(public\.)?"?chatbot_turns|INSERT INTO/i);
    expect(sql).not.toMatch(/DELETE FROM|INSERT INTO/i);
    expect(sql).not.toMatch(/POLICY/i);
    expect(chatbotTurnEntity.access).toMatchObject({
      create: 'guest',
      read: 'admin',
      update: 'admin',
      delete: 'admin',
    });
  });

  it("an index on the visitor's rows; the conversations view runs with the caller's rights, for signed-in callers", () => {
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS chatbot_turns_owner_idx\s+ON public\."chatbot_turns" \(created_by_id, tenant_id, conversation_id\)\s+WHERE created_by_id IS NOT NULL;/
    );
    expect(sql).toContain('CREATE OR REPLACE VIEW public."chatbot_conversations" WITH (security_invoker = true) AS');
    for (const column of ['conversation_id', 'tenant_id', 'created_by_id', 'started_at', 'last_at', 'audience', 'opening', 'acted']) {
      expect(sql).toMatch(new RegExp(`\\b${column}\\b`));
    }
    // The last turn's audience; the first pick's or typed text's outputs.
    expect(sql).toContain('(array_agg(t.audience ORDER BY t.seq DESC))[1] AS audience');
    expect(sql).toMatch(/array_agg\(t\.outputs ORDER BY t\.seq\) FILTER \(\s+WHERE t\.actor = 'user' AND \(t\.input \? 'choiceId' OR t\.input \? 'text'\)/);
    expect(sql).toContain('REVOKE ALL ON public."chatbot_conversations" FROM PUBLIC, anon;');
    expect(sql).toContain('GRANT SELECT ON public."chatbot_conversations" TO authenticated;');
  });

  it('the claim: definer rights, empty search_path, an account required, refused for another account, guest turns of one conversation only, service_role only', () => {
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.chatbot_claim_conversation\(p_conversation_id text, p_user_id uuid\)\s+RETURNS boolean\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = ''/
    );
    expect(claimBody).toMatch(/IF p_user_id IS NULL THEN\s+RAISE EXCEPTION/);
    // Concurrent claims of one conversation wait for each other.
    expect(claimBody).toMatch(/WHERE conversation_id = p_conversation_id FOR UPDATE;/);
    expect(claimBody).toMatch(
      /IF EXISTS \(\s+SELECT 1 FROM public\."chatbot_turns"\s+WHERE conversation_id = p_conversation_id\s+AND created_by_id IS NOT NULL\s+AND created_by_id <> p_user_id\s+\) THEN\s+RETURN false;/
    );
    expect(claimBody).toMatch(
      /UPDATE public\."chatbot_turns" SET created_by_id = p_user_id\s+WHERE conversation_id = p_conversation_id\s+AND created_by_id IS NULL\s+AND audience = 'public';\s+RETURN true;/
    );
    expect(claimBody.match(/UPDATE public/g)).toHaveLength(1);
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.chatbot_claim_conversation(text, uuid) FROM PUBLIC, anon, authenticated;'
    );
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.chatbot_claim_conversation(text, uuid) TO service_role;');
  });
});
