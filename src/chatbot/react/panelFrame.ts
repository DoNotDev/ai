// packages/features/ai/src/chatbot/react/panelFrame.ts

/**
 * @fileoverview Chat panel frame styles
 * @description The panel's frame (its surface, desktop and phone sizes, header and transcript
 * frame), shared by the real window (`ChatWindow`, lazy) and the placeholder panel the launcher
 * shows while that window loads (`ChatPanelShell`, in the page bundle): the panel opens at its
 * final size, nothing jumps when the window takes over. Styles only: keep this module free of
 * imports.
 *
 * @version 0.1.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

/**
 * Class on the panel, for the app theme: the panel is a framework floating surface
 * (`.dndev-floating`: `--popover`, `--line-2` border, `--radius-floating`, `--shadow-md`), and an
 * app gives its chat window its own look by setting those same tokens on this class in its theme;
 * the transcript's wallpaper, the header and typing bar, the visitor's bubbles and the reply
 * buttons' text are `--chat-wallpaper`, `--chat-bar`, `--chat-bubble-in`, `--chat-bubble-out` and `--chat-reply`;
 * the desktop panel's edges toward the page are `--chat-panel-border`.
 */
export const PANEL_CLASS = 'dndev-floating dndev-chatbot-panel';

/** Layout only: the look (border, radius, shadow) is the floating surface's. */
const panelBase = {
  position: 'fixed',
  zIndex: 'var(--z-modal)',
  padding: 0,
  // clip, not hidden: a clipped box cannot be scrolled (no layout jump on scrollIntoView).
  overflow: 'clip',
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--popover)',
  // Focus lands on the panel itself when nothing in it should take it: no ring around the window.
  outline: 'none',
} as const;

/**
 * Desktop panel: docked flush to the viewport's end and bottom edges (against the scrollbar),
 * never floating with a gap. Owner decision 2026-11-30: a strip of page left visible under or
 * beside the panel reads as part of the chat (a product name under the typing field looked like
 * a chat item). Only the top-start corner stays rounded; the edges on the viewport side have no
 * corner and no border. The edges toward the page take `--chat-panel-border` (default a 2px
 * `--accent` line, owner 2026-12-07: the window never merges with the app behind it; an app opts
 * out in its theme).
 */
export const panelDesktopStyle = {
  ...panelBase,
  insetInlineEnd: 0,
  insetBlockEnd: 0,
  width: 'min(var(--panel-width-lg), calc(100vw - var(--gap-md)))',
  height: 'min(calc(1.75 * var(--panel-width-lg)), calc(100dvh - var(--gap-md)))',
  borderBlockStart: 'var(--chat-panel-border)',
  borderInlineStart: 'var(--chat-panel-border)',
  borderStartEndRadius: 'var(--radius-none)',
  borderEndStartRadius: 'var(--radius-none)',
  borderEndEndRadius: 'var(--radius-none)',
  borderInlineEnd: 'none',
  borderBlockEnd: 'none',
} as const;

/**
 * Phone panel: full screen, modal (no corner, no shadow, no border: nothing around it). With the
 * on-screen keyboard open, the visual viewport is shorter than the layout viewport (iOS keeps
 * fixed elements behind the keyboard): the window writes `--chat-vv-top` / `--chat-vv-height`
 * from `window.visualViewport` so the panel always fills what is visible and the typing field
 * stays above the keyboard. Safe-area insets keep the header and the typing field clear of the
 * notch and the home indicator.
 */
export const panelCompactStyle = {
  ...panelBase,
  insetInline: 0,
  insetBlockStart: 'var(--chat-vv-top, 0px)',
  height: 'var(--chat-vv-height, 100dvh)',
  border: 'none',
  borderRadius: 'var(--radius-none)',
  boxShadow: 'var(--shadow-none)',
  paddingBlockEnd: 'env(safe-area-inset-bottom)',
} as const;


/** Inline padding shared by the transcript and the typing bar: their start edges line up. */
export const EDGE = 'var(--gap-md)';

/**
 * Header: the chat bar surface (same as the typing bar), no divider. Its end padding is `EDGE`
 * minus the icon buttons' own inset, so the close glyph sits as far from the end edge as the
 * avatar from the start edge.
 */
export const headerStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--gap-sm)',
  paddingBlock: 'calc(var(--gap-sm) / 2)',
  paddingInlineStart: EDGE,
  paddingInlineEnd: `calc(${EDGE} - (0.75 * var(--touch-target) - var(--icon-md)) / 2)`,
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

export const headerCompactStyle = {
  ...headerStyle,
  paddingBlockStart: 'calc(var(--gap-sm) / 2 + env(safe-area-inset-top))',
} as const;

export const avatarSmallStyle = { flex: '0 0 auto', display: 'flex' } as const;


export const headerButtonStyle = {
  width: 'calc(0.75 * var(--touch-target))',
  height: 'calc(0.75 * var(--touch-target))',
  minHeight: 0,
  padding: 0,
  flex: '0 0 auto',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
} as const;

/** The transcript and its scroll-to-bottom button. */
export const logFrameStyle = {
  position: 'relative',
  flex: '1 1 auto',
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--chat-wallpaper)',
} as const;

