// packages/features/ai/src/chatbot/react/chatScale.ts

/**
 * @fileoverview Chat scale
 * @description The bot's own type and sizes as the CSS custom properties the panel and the teaser
 * root declare. A leaf module with no imports: the launcher (page bundle) and the panel's frame
 * both read it, and the launcher must not reach the frame.
 *
 * @version 0.1.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

/**
 * The bot's own scale (owner 2026-12-13: the bot owns its look, the app gives the colours): the
 * global tokens the framework components inside the bot read (Text, Button, Textarea...) are
 * re-declared from the `--chat-*` size tokens (`variables.css`: literal rem values), so the bot
 * looks the same in every app, whatever its density or its own `--font-size-*`. Custom-property
 * scoping: set on the panel root (and the teaser), every descendant inherits it. The root's own
 * `fontSize` and `lineHeight` make everything inherited follow. Colours and the font family stay
 * the app theme's. `--font-size-input` stays the app's: it is never below 16px (iOS zooms a
 * focused field under it).
 */
export const chatScaleStyle = {
  '--font-size-base': 'var(--chat-text)',
  '--font-size-sm': 'var(--chat-text)',
  '--font-size-xs': 'var(--chat-meta)',
  '--line-height': 'var(--chat-line-height)',
  '--gap-sm': 'var(--chat-gap)',
  '--gap-md': 'var(--chat-edge)',
  '--touch-target': 'var(--chat-control)',
  '--icon-md': 'var(--chat-icon)',
  fontSize: 'var(--chat-text)',
  lineHeight: 'var(--chat-line-height)',
} as const;
