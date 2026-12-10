'use client';
// packages/features/ai/src/chatbot/react/ChatChoices.tsx

/**
 * @fileoverview Chat reply buttons
 * @description The visitor's answers to a bot question, on the visitor's side (owner 2026-12-09:
 * « those are MY answers »): every choice is its own button, stacked under the bot's bubble and
 * aligned to the visitor's end of the transcript, none hidden behind a list. Each is a pill in
 * `--chat-reply` on `--chat-reply-background` (default the visitor's bubble colour,
 * `--chat-bubble-out`), in a column: touch-target tall on the phone, 36px in the docked desktop
 * panel. A tap becomes the visitor's own message (the pick bubble, `ChatMessageView`) and the buttons go; the
 * pencil on that bubble brings them back, the pick marked (a check, a tint) and focused (D5:
 * every menu stays answerable). A reply that cannot be picked now (its condition is false) is
 * disabled. Keyboard (W6, W6b): each menu is a framework `Toolbar` (Radix Toolbar, WAI-ARIA APG
 * toolbar: one tab stop, entered on the reply last focused, else the first enabled one; arrows,
 * Home and End move inside it, disabled replies skipped).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef } from 'react';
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
}

/** Props of {@link ChatChoices}. */
export interface ChatChoicesProps {
  replies: readonly ChatReply[];
  /** Called with the picked reply's id. */
  onPick: (id: string) => void;
  /** Accessible name of the replies (the bubble's question). */
  title: string;
  /** Every reply dimmed and not tappable (the bot is answering, or a new tree is loading). */
  disabled?: boolean;
  /** Phone layout (touch): replies at the full touch-target height; else 36px (docked panel). */
  compact: boolean;
}

/**
 * A reply that cannot be picked now (its condition is false, or a past conversation's reply gone
 * from the tree): muted text, no pointer. The inline reply colour would otherwise hide the disabled
 * look.
 */
const UNAVAILABLE = { color: 'var(--muted-foreground)', cursor: 'default' } as const;

/** A menu's replies: a column on the visitor's side, each pill as wide as its title. */
const columnStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: 'calc(var(--gap-sm) / 2)',
} as const;
/**
 * A reply on the phone (touch): the full touch target (`--touch-target`).
 */
const chipStyle = {
  height: 'auto',
  minHeight: 'var(--touch-target)',
  paddingInline: 'var(--gap-md)',
  borderRadius: 'var(--radius-full)',
  border: 'var(--border-width) solid var(--chat-reply)',
  background: 'var(--chat-reply-background)',
  color: 'var(--chat-reply)',
  fontWeight: 'var(--font-weight-medium)',
  textAlign: 'center',
} as const;
/**
 * A reply in the docked desktop panel (a pointer, little height): as tall as the header's icon
 * buttons (`0.75 * --touch-target`, 36px; WCAG 2.5.8 asks 24px).
 */
const chipDockedStyle = {
  ...chipStyle,
  minHeight: 'calc(0.75 * var(--touch-target))',
  paddingBlock: 'calc(var(--gap-sm) / 2)',
} as const;
/** The picked reply of a menu brought back: a light tint of the reply colour. */
const PICKED = {
  background: 'color-mix(in oklab, var(--chat-reply) 12%, var(--chat-reply-background))',
} as const;
const OFF = { ...UNAVAILABLE, borderColor: 'var(--line-2)' } as const;
/** Every reply look, by layout (phone or docked panel), picked mark and availability. */
const CHIP_STYLES = {
  compact: {
    plain: { on: chipStyle, off: { ...chipStyle, ...OFF } },
    picked: { on: { ...chipStyle, ...PICKED }, off: { ...chipStyle, ...PICKED, ...OFF } },
  },
  docked: {
    plain: { on: chipDockedStyle, off: { ...chipDockedStyle, ...OFF } },
    picked: { on: { ...chipDockedStyle, ...PICKED }, off: { ...chipDockedStyle, ...PICKED, ...OFF } },
  },
} as const;

/** Data attribute marking the picked reply of a menu brought back (it takes the focus). */
const PICKED_ATTRIBUTE = 'data-chat-picked';

/**
 * A menu's replies: a column of pills on the visitor's side, under the bot's bubble. Rendered
 * while the menu is unanswered, or brought back by the pencil of its pick.
 */
export function ChatChoices({ replies, onPick, title, disabled, compact }: ChatChoicesProps) {
  const { t } = useChatShell().useTranslation('ai');
  const groupRef = useRef<HTMLDivElement>(null);

  // A menu brought back by its pencil puts the focus on its pick (the pencil is gone).
  useEffect(() => {
    groupRef.current
      ?.querySelector<HTMLElement>(`[${PICKED_ATTRIBUTE}]`)
      ?.focus({ preventScroll: true });
  }, []);

  return (
    <Toolbar
      ref={groupRef}
      orientation="vertical"
      aria-label={title}
      style={columnStyle}
    >
      {replies.map((reply) => (
        <ToolbarButton asChild key={reply.id}>
          <Button
            data-chat-picked={reply.picked ? '' : undefined}
            variant="ghost"
            wrap
            icon={reply.picked ? Check : undefined}
            style={
              CHIP_STYLES[compact ? 'compact' : 'docked'][reply.picked ? 'picked' : 'plain'][
                reply.disabled ? 'off' : 'on'
              ]
            }
            disabled={disabled || reply.disabled}
            onClick={() => onPick(reply.id)}
          >
            {reply.label}
            {reply.picked ? <VisuallyHidden>{t('chatbot.picked')}</VisuallyHidden> : null}
          </Button>
        </ToolbarButton>
      ))}
    </Toolbar>
  );
}
