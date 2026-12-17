// packages/features/ai/src/chatbot/react/panelFrame.ts

/**
 * @fileoverview Chat panel frame styles
 * @description The panel's frame (its surface, desktop and phone sizes, header, transcript and
 * typing bar, the bot's bubble and the typing dots' row), shared by the real window (`ChatWindow`,
 * lazy), the inline panel (`InlineChatPanel`) and the placeholder panel the launcher shows while
 * that window loads (`ChatPanelShell`, in the page bundle): the panel opens at its final size and look with the typing dots where the
 * window draws them (owner rule 2026-12-10: the dots or the final message, nothing in between),
 * nothing jumps or fades when the window takes over. Styles only: its one import is the light
 * leaf `chatScale`.
 *
 * @version 0.4.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { chatScaleStyle } from './chatScale';

/**
 * Class on the panel, for the app theme: the panel is a framework floating surface
 * (`.dndev-floating`: `--popover`, `--line-2` border, `--radius-floating`, `--shadow-md`), and an
 * app gives its chat window its own look by setting those same tokens on this class in its theme;
 * the transcript's wallpaper, the header and typing bar, the visitor's bubbles and the reply
 * buttons' text are `--chat-wallpaper`, `--chat-bar`, `--chat-bubble-in`, `--chat-bubble-out` and `--chat-reply`;
 * the desktop panel's edges toward the page are `--chat-panel-border`. The sizes are the bot's own
 * (`--chat-text`, `--chat-meta`, ...: see {@link chatScaleStyle} in `chatScale.ts`).
 */
export const PANEL_CLASS = 'dndev-floating dndev-chatbot-panel';

/** Layout only: the look (border, radius, shadow) is the floating surface's. */
const panelBase = {
  ...chatScaleStyle,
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
  // The launcher's placeholder panel shows this frame at once: the real window takes over in place,
  // never fading in over it (the floating surface's `floating-in` made the panel blink on open).
  animation: 'none',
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

/**
 * Inline panel (`InlineChatPanel`, the admin console's test pane): the same surface and scale in
 * the page's flow, the docked panel's width at most and its height (at most 80% of the screen),
 * the floating surface's own border and corners.
 */
export const panelInlineStyle = {
  ...panelBase,
  position: 'relative',
  zIndex: 'auto',
  width: '100%',
  maxWidth: 'var(--panel-width-lg)',
  height: 'min(calc(1.75 * var(--panel-width-lg)), 80dvh)',
} as const;


/** Inline padding shared by the transcript and the typing bar: their start edges line up. */
export const EDGE = 'var(--chat-edge)';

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
  paddingInlineEnd: `calc(${EDGE} - (var(--chat-control) - var(--chat-icon)) / 2)`,
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

export const headerCompactStyle = {
  ...headerStyle,
  paddingBlockStart: 'calc(var(--gap-sm) / 2 + env(safe-area-inset-top))',
} as const;

export const avatarSmallStyle = { flex: '0 0 auto', display: 'flex' } as const;


export const headerButtonStyle = {
  width: 'var(--chat-control)',
  height: 'var(--chat-control)',
  minHeight: 0,
  padding: 0,
  flex: '0 0 auto',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
} as const;

/**
 * A round button beside a typing field (the typing bar's mic / send / stop, an in-place edit's
 * ✓ and ✕): a touch target, fully rounded.
 */
export const roundButtonStyle = {
  width: 'var(--chat-control)',
  height: 'var(--chat-control)',
  minHeight: 0,
  padding: 0,
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  flex: '0 0 auto',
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

/** The transcript: scrolls, its messages pushed to the bottom ({@link logContentStyle}). */
export const logStyle = {
  flex: '1 1 auto',
  minHeight: 0,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  padding: `var(--gap-sm) ${EDGE}`,
  display: 'flex',
  flexDirection: 'column',
  // Programmatic focus lands here when no field takes it (`focusInto`): no ring.
  outline: 'none',
} as const;

/**
 * The messages, at the bottom of the log (no void above the typing bar), still scrollable. The
 * box itself fills the log from its top and holds its messages at its end: it never moves when
 * the typing dots give way to a taller message (the welcome after the dots: no layout shift,
 * owner rule 2026-12-10), where a box pushed down by an auto margin would move its top up.
 * Observed: when it outgrows the log (an image loads) the latest message stays in view.
 */
export const logContentStyle = {
  flex: '1 0 auto',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-end',
} as const;

/** The typing dots' row: a group's first bubble after the visitor, else grouped with the bot's. */
export const typingRowStyle = {
  display: 'flex',
  marginBlockStart: 'var(--gap-sm)',
} as const;
export const typingRowGroupedStyle = {
  ...typingRowStyle,
  marginBlockStart: 'calc(var(--gap-sm) / 4)',
} as const;

/**
 * The typing field's line (`ChatTextField`'s textarea): its text size, line height and block
 * padding, declared here with {@link FIELD_HEIGHT}, the height they give one line.
 */
export const fieldLineStyle = {
  fontSize: 'var(--font-size-input)',
  lineHeight: 'var(--line-height)',
  paddingBlock: 'var(--gap-sm)',
} as const;

/**
 * The empty typing field's height: one line of {@link fieldLineStyle}, at least a control's
 * height. The window's field keeps it to the fraction of a pixel while its text fits one line
 * (`fitHeight`), and the placeholder panel draws its field at it: the typing bar, so the
 * transcript's bottom and the typing dots on it, sit where the placeholder drew them when the
 * window takes over (owner rule 2026-12-10).
 */
export const FIELD_HEIGHT = `max(var(--chat-control), calc(${fieldLineStyle.lineHeight} * ${fieldLineStyle.fontSize} + 2 * ${fieldLineStyle.paddingBlock}))`;

/** Typing bar: the chat bar surface (same as the header), no divider. */
export const inputAreaStyle = {
  padding: `var(--gap-sm) ${EDGE}`,
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

/** Bubble corner radius: the bot's own (`--chat-radius`). */
export const BUBBLE_RADIUS = 'var(--chat-radius)';

/** Bubble card: text on top, attached reply buttons under it, clipped to the bubble's corners. */
export const bubbleBase = {
  position: 'relative',
  minWidth: 0,
  borderRadius: BUBBLE_RADIUS,
  overflowWrap: 'anywhere',
  lineHeight: 'var(--chat-line-height)',
  WebkitTouchCallout: 'none',
} as const;

/** The bot's bubble (its messages and its typing dots). */
export const botBubbleStyle = {
  ...bubbleBase,
  background: 'var(--chat-bubble-in)',
  color: 'var(--card-foreground)',
  boxShadow: 'var(--shadow-sm)',
} as const;

/**
 * The tail's nib: a small right triangle outside the square corner, its flat side on the
 * bubble's top line (WhatsApp). Border triangle on logical sides: it mirrors in right-to-left.
 */
export const NIB = 'var(--chat-gap)';
export const nibBase = {
  position: 'absolute',
  insetBlockStart: 0,
  width: 0,
  height: 0,
  pointerEvents: 'none',
} as const;
export const botNibStyle = {
  ...nibBase,
  insetInlineStart: `calc(-1 * ${NIB})`,
  borderBlockStart: `${NIB} solid var(--chat-bubble-in)`,
  borderInlineStart: `${NIB} solid transparent`,
} as const;
