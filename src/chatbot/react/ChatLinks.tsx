'use client';
// packages/features/ai/src/chatbot/react/ChatLinks.tsx

/**
 * @fileoverview Chat links
 * @description The titled links of an answer (`ChatMessageView`) or of a form's question (`ChatForm`).
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

/** A link in the chat: the text's colour, underlined. */
export const linkStyle = { color: 'inherit', textDecoration: 'underline' } as const;

/** A link the server gave: http(s) and mailto only (anything else is its title alone). */
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/**
 * Titled links, one per line, in a text that keeps its line breaks. `afterText`: a text precedes
 * them (a line break before the first).
 */
export function ChatLinks({ links, afterText }: { links: readonly { title: string; url: string }[]; afterText: boolean }) {
  return (
    <>
      {links.map((link, index) => (
        <span key={index}>
          {index > 0 || afterText ? '\n' : null}
          {SAFE_LINK.test(link.url) ? (
            <a
              href={link.url}
              target={link.url.toLowerCase().startsWith('mailto:') ? undefined : '_blank'}
              rel="noopener noreferrer"
              style={linkStyle}
            >
              {link.title}
            </a>
          ) : (
            link.title
          )}
        </span>
      ))}
    </>
  );
}
