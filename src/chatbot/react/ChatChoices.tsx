'use client';
// packages/features/ai/src/chatbot/react/ChatChoices.tsx

/**
 * @fileoverview Chat reply buttons
 * @description The visitor's answers to a bot question, on the visitor's side (owner 2026-12-09:
 * « those are MY answers »): every choice is its own button, under the bot's bubble, side by side
 * and wrapping, none hidden behind a list. Each row is filled edge to edge: the replies of a row
 * share its whole width (owner 2026-12-15: « [ Oui ] [ Non ] », no blank space). Each is a
 * rounded rectangle (`--radius-interactive`) in `--chat-reply` on `--chat-reply-background` (default the visitor's bubble colour,
 * `--chat-bubble-out`), at the bot's compact control height (`--chat-control`, 36px). A tap
 * becomes the visitor's own message (the pick bubble, `ChatMessageView`) and the buttons go; the
 * pencil on that bubble brings them back, the pick marked (a check, a tint) and focused (D5:
 * every menu stays answerable). A reply that cannot be picked now (its condition is false) is
 * disabled. What a step does with its answers is a row of its own under them (`actions`, owner
 * 2026-12-16): the one that goes on ([Valider], [Envoyer]) filled, taking the space left, [Annuler]
 * bare text at the end. Keyboard (W6, W6b): each menu is a framework `Toolbar` (Radix Toolbar, WAI-ARIA APG
 * toolbar: one tab stop, entered on the reply last focused, else the first enabled one; arrows,
 * Home and End move inside it, disabled replies skipped).
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { Check } from 'lucide-react';

import {
  Button,
  Toolbar,
  ToolbarButton,
  VisuallyHidden,
} from '@donotdev/components';

import { useChatShell } from './shell';

/** One reply: a choice of a menu. */
export interface ChatReply {
  id: string;
  /** Title (already translated). */
  label: string;
  /** Picked: a multi-choice step's option the visitor toggled on. */
  picked?: boolean;
  /** Cannot be picked now. */
  disabled?: boolean;
  /** An action's look: `primary` goes on (filled), `quiet` leaves (bare text); else a reply's. */
  look?: 'primary' | 'quiet';
}

/** Props of {@link ChatChoices}. */
export interface ChatChoicesProps {
  replies: readonly ChatReply[];
  /** The step's actions, in one row under the replies. */
  actions?: readonly ChatReply[];
  /** Controls at the start of the actions' row (a files step's [camera] [attach]). */
  leading?: ReactNode;
  /** Called with the picked reply's (or action's) id. */
  onPick: (id: string) => void;
  /** Accessible name of the replies (the bubble's question). */
  title: string;
  /** Brought back by the pencil of its pick: the pick takes the focus (the pencil is gone). */
  focusPicked?: boolean;
  /** Every reply dimmed and not tappable (the bot is answering, or a new tree is loading). */
  disabled?: boolean;
}

/**
 * A reply that cannot be picked now (its condition is false, or a past conversation's reply gone
 * from the tree): muted text, no pointer. The inline reply colour would otherwise hide the disabled
 * look.
 */
const UNAVAILABLE = { color: 'var(--muted-foreground)', cursor: 'default' } as const;

/**
 * A menu's replies: side by side, wrapping; a reply grows from its title's width so each row
 * spans the whole line (owner 2026-12-15, replacing 2026-12-13's end-aligned pills). Logical
 * properties only.
 */
const rowStyle = {
  display: 'flex',
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: 'calc(var(--chat-gap) / 2)',
} as const;
/** The replies' row, the actions' row under it. */
const rowsStyle = { ...rowStyle, flexDirection: 'column', flexWrap: 'nowrap' } as const;
/**
 * A reply: the bot's compact control height (`--chat-control`, 36px; WCAG 2.5.8 asks 24px), the
 * same on the phone and in the docked panel.
 */
const chipStyle = {
  flex: '1 1 auto',
  height: 'auto',
  minHeight: 'var(--chat-control)',
  paddingBlock: 'calc(var(--chat-gap) / 2)',
  paddingInline: 'var(--chat-edge)',
  borderRadius: 'var(--radius-interactive)',
  border: 'var(--border-width) solid var(--chat-reply)',
  background: 'var(--chat-reply-background)',
  color: 'var(--chat-reply)',
  fontWeight: 'var(--font-weight-medium)',
  textAlign: 'center',
} as const;
/** The picked reply of a menu brought back: a light tint of the reply colour. */
const PICKED = {
  background: 'color-mix(in oklab, var(--chat-reply) 12%, var(--chat-reply-background))',
} as const;
const OFF = { ...UNAVAILABLE, borderColor: 'var(--line-2)' } as const;
/** The action that goes on: a reply's two colours swapped, so as readable. */
const PRIMARY = { background: 'var(--chat-reply)', color: 'var(--chat-reply-background)' } as const;
/** The action that leaves: bare text, at the row's end when alone. */
const quietStyle = {
  ...chipStyle,
  flex: '0 0 auto',
  marginInlineStart: 'auto',
  borderColor: 'transparent',
  background: 'transparent',
  color: 'var(--muted-foreground)',
} as const;
/** Every reply look, by picked mark (an action: by its look) and availability. */
const CHIP_STYLES = {
  plain: { on: chipStyle, off: { ...chipStyle, ...OFF } },
  picked: { on: { ...chipStyle, ...PICKED }, off: { ...chipStyle, ...PICKED, ...OFF } },
  primary: { on: { ...chipStyle, ...PRIMARY }, off: { ...chipStyle, ...OFF } },
  quiet: { on: quietStyle, off: quietStyle },
} as const;

/** Data attribute marking the picked reply of a menu brought back (it takes the focus). */
const PICKED_ATTRIBUTE = 'data-chat-picked';

/**
 * A menu's replies: a wrapping row of rounded rectangles filling the line, under the bot's bubble. Rendered
 * while the menu is unanswered, or brought back by the pencil of its pick. A step's actions make
 * the row under them.
 */
export function ChatChoices({ replies, actions = [], leading, onPick, title, focusPicked = false, disabled }: ChatChoicesProps) {
  const { t } = useChatShell().useTranslation('ai');
  const groupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusPicked) return;
    groupRef.current
      ?.querySelector<HTMLElement>(`[${PICKED_ATTRIBUTE}]`)
      ?.focus({ preventScroll: true });
  }, [focusPicked]);

  const button = (reply: ChatReply) => (
    <ToolbarButton asChild key={reply.id}>
      <Button
        data-chat-picked={reply.picked ? '' : undefined}
        variant="ghost"
        wrap
        icon={reply.picked ? Check : undefined}
        style={CHIP_STYLES[reply.look ?? (reply.picked ? 'picked' : 'plain')][reply.disabled ? 'off' : 'on']}
        disabled={disabled || reply.disabled}
        onClick={() => onPick(reply.id)}
      >
        {reply.label}
        {reply.picked ? <VisuallyHidden>{t('chatbot.picked')}</VisuallyHidden> : null}
      </Button>
    </ToolbarButton>
  );

  return (
    <Toolbar ref={groupRef} orientation="horizontal" aria-label={title} style={rowsStyle}>
      {replies.length > 0 ? <div style={rowStyle}>{replies.map(button)}</div> : null}
      {leading || actions.length > 0 ? (
        <div style={rowStyle}>
          {leading}
          {actions.map(button)}
        </div>
      ) : null}
    </Toolbar>
  );
}
