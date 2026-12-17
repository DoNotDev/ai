'use client';
// packages/features/ai/src/chatbot/react/ChatWindow.tsx

/**
 * @fileoverview Chat window (lazy): the panel's sheet frame
 * @description The app's bot's window (`ChatBot`): the chat panel (`ChatPanel`: header,
 * transcript, choices, typing bar; every behaviour of the conversation is there) in its sheet.
 * Loaded on the first open only (`React.lazy`): the page bundle carries the launcher, not this.
 * It opens at its final look, in place of the launcher's placeholder frame (no enter animation:
 * `panelFrame`), its typing dots where the placeholder drew them (`ChatTypingBubble`). `ChatBot`
 * mounts it once the server's first list is in: the header's actions (History only when the list
 * holds it) are final from its first frame, never one popping in (owner rule 2026-12-10).
 *
 * Layering (owner decisions 2026-11-30-chatbot-mobile-layering): on a phone the panel is a
 * full-screen modal dialog (the page behind is hidden from assistive technology, scroll-locked
 * and unreachable, focus stays inside, Escape closes); from the tablet breakpoint (768px) up it is
 * a docked non-modal dialog that stays open beside the page (W5b, owner 2026-12-05: clicks and
 * focus on the page keep it, `dismissOnOutside={false}`), closed by its close button or Escape,
 * Escape also with focus on the page (WCAG 2.2 SC 2.4.11). Both are Radix Dialog (the primitive
 * of every framework sheet and dialog), never a native `<dialog>`. Focus goes into the panel on
 * every open and, on close, back to the launcher when it went down with the panel; on a phone the
 * panel follows the visual viewport (the on-screen keyboard).
 *
 * @version 0.6.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useLayoutEffect, useRef } from 'react';

import {
  SheetContentPrimitive,
  SheetOverlayPrimitive,
  SheetPortalPrimitive,
  SheetPrimitive,
} from '@donotdev/components';

import { focusLauncher } from './ChatLauncher';
import { ChatPanel, focusInto } from './ChatPanel';
import type { ChatPanelLook } from './ChatPanel';
import { COMPACT_QUERY } from './helpers';
import { PANEL_CLASS, panelCompactStyle, panelDesktopStyle } from './panelFrame';
import { useMediaMatch } from './useMediaMatch';

/** Phone backdrop: carries the modal scroll lock (Radix), hidden under the full-screen panel. */
const overlayCompactStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 'var(--z-modal)',
  background: 'var(--background)',
} as const;

/** Writes the visual viewport's top offset and height as CSS variables on `element`. */
function trackVisualViewport(element: HTMLElement): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const update = () => {
    element.style.setProperty('--chat-vv-top', `${viewport.offsetTop}px`);
    element.style.setProperty('--chat-vv-height', `${viewport.height}px`);
  };
  update();
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
  };
}

/**
 * On close, focus goes back to the launcher when it went down with the panel (nothing focused, or
 * still inside the closing panel): never lost on the page (WCAG 2.4.3). A sheet or page the chat
 * opened keeps its focus. Runs when the panel unmounts, after its exit animation: checking on the
 * `open` change instead found focus still inside the panel and never moved it.
 */
const returnFocusOnClose = (event: Event) => {
  event.preventDefault();
  const active = document.activeElement;
  if (!active || active === document.body || active.closest(`.${PANEL_CLASS}`)) {
    focusLauncher();
  }
};

/**
 * Panel mounted (Radix): focus goes into it, also when the conversation was already waiting
 * (reopen, a teaser starting on a prompt), when no new menu or input would trigger it.
 */
const focusOnMount = (event: Event) => {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) focusInto(event.currentTarget);
};

/** Props of {@link ChatWindow}: how the panel looks and its open state (the bot is read through `useChatbot`). */
export interface ChatWindowProps extends ChatPanelLook {
  open: boolean;
  panelId: string;
  onOpenChange: (open: boolean) => void;
  /** The panel is on screen (true) or gone (false): the launcher's placeholder panel gives way. */
  onMounted: (mounted: boolean) => void;
}

/**
 * The chat window: the panel ({@link ChatPanel}) in its sheet. Focus goes into it on every open
 * (see `focusInto`: never a reply button, never a field on a touch screen); Escape closes it (in an
 * answer edited in place, it cancels that edit).
 *
 * @param props - Display props and the open state from the bot
 */
export function ChatWindow({ open, panelId, onOpenChange, onMounted, ...look }: ChatWindowProps) {
  const compact = useMediaMatch(COMPACT_QUERY);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Tells the launcher its placeholder panel can leave: this window is on screen (before the
  // browser paints it: never both panels in one frame).
  useLayoutEffect(() => {
    if (!open) return;
    onMounted(true);
    return () => onMounted(false);
  }, [open, onMounted]);

  // Phone: keep the panel above the on-screen keyboard.
  useEffect(() => {
    const element = panelRef.current;
    if (!open || !compact || !element) return;
    return trackVisualViewport(element);
  }, [open, compact]);

  return (
    <ChatPanel
      {...look}
      open={open}
      frameRef={panelRef}
      sheet={{ compact, onClose: () => onOpenChange(false) }}
      frame={(inside) => (
        <SheetPrimitive open={open} onOpenChange={onOpenChange} modal={compact}>
          <SheetPortalPrimitive>
            {compact ? <SheetOverlayPrimitive style={overlayCompactStyle} /> : null}
            <SheetContentPrimitive
              ref={panelRef}
              id={panelId}
              className={PANEL_CLASS}
              aria-modal={compact ? true : undefined}
              aria-describedby={undefined}
              style={compact ? panelCompactStyle : panelDesktopStyle}
              onOpenAutoFocus={focusOnMount}
              onCloseAutoFocus={returnFocusOnClose}
              // Escape in an answer edited in place cancels that edit, never closes the window
              onEscapeKeyDown={(event) => {
                if (event.target instanceof Element && event.target.closest('[data-chat-edit]'))
                  event.preventDefault();
              }}
              dismissOnOutside={compact}
            >
              {inside}
            </SheetContentPrimitive>
          </SheetPortalPrimitive>
        </SheetPrimitive>
      )}
    />
  );
}

export default ChatWindow;
