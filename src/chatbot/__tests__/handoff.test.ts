import { afterEach, describe, expect, it, vi } from 'vitest';

import { CHAT_HANDOFF_REF_LENGTH, CHAT_HANDOFF_TEXTS, createChatHandoff } from '../handoff';

/** Says a key as `key|ref`, the way a translator fills `{{ref}}`. */
const translate = (key: string, values: Record<string, unknown>) => `${key}|${String(values.ref)}`;

const contextId = () => '0123456789abcdef';

afterEach(() => vi.unstubAllGlobals());

describe('createChatHandoff', () => {
  it('opens the mail app on the address with the framework subject and body and the conversation reference', () => {
    const location = { href: '' };
    vi.stubGlobal('window', { location });
    createChatHandoff({ email: 'help@example.com' }, translate, contextId)({});
    const ref = contextId().slice(0, CHAT_HANDOFF_REF_LENGTH);
    expect(location.href).toBe(
      `mailto:help@example.com?subject=${encodeURIComponent(`${CHAT_HANDOFF_TEXTS.subject}|${ref}`)}&body=${encodeURIComponent(`${CHAT_HANDOFF_TEXTS.body}|${ref}`)}`
    );
    expect(ref).toBe('01234567');
  });

  it("takes the host's own subject and body keys", () => {
    const location = { href: '' };
    vi.stubGlobal('window', { location });
    createChatHandoff(
      { email: 'a@b.c', subject: 'own.subject', body: 'own.body' },
      (key) => key,
      contextId
    )({});
    expect(location.href).toBe('mailto:a@b.c?subject=own.subject&body=own.body');
  });

  it('does nothing until the visitor presses it (nothing opens when it is only created)', () => {
    const location = { href: 'unchanged' };
    vi.stubGlobal('window', { location });
    createChatHandoff({ email: 'a@b.c' }, translate, contextId);
    expect(location.href).toBe('unchanged');
  });
});
