'use client';
// packages/features/ai/src/chatbot/react/ChatChoices.tsx

/**
 * @fileoverview Chat reply buttons and choice list
 * @description WhatsApp interactive messages under a bot bubble: up to `CHAT_REPLY_BUTTONS_MAX`
 * (3) choices as reply buttons attached to the bubble (stacked, full bubble width, on
 * `--chat-reply-background`, default the visitor's neutral `--chat-bubble-out`: they are the
 * visitor's answers, while the bot's text above keeps the brand tint, owner decision 2026-12-02;
 * text in `--chat-reply`, hairline separators; a keyboard focus ring is drawn inside the button only,
 * rounded with the bubble's corners, nothing outside it); more as one "see options" button opening a bottom sheet list inside
 * the chat panel (Radix Dialog, the primitive of every framework sheet: focus trapped, Escape
 * closes the list only). Used for the live menu and for the rating follow-ups (end rating, skip).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { createContext, useContext, useState } from 'react';
import type { CSSProperties } from 'react';
import { List } from 'lucide-react';

import {
  Button,
  SheetContentPrimitive,
  SheetOverlayPrimitive,
  SheetPortalPrimitive,
  SheetPrimitive,
  SheetTitlePrimitive,
  Stack,
  Text,
} from '@donotdev/components';

import { getChoiceLayout } from './helpers';
import { useChatShell } from './shell';

/** The chat panel element: the choice list opens inside it (null before it mounts). */
const ChatPanelContext = createContext<HTMLElement | null>(null);

/** Provides the chat panel element to the lists opened in it. */
export const ChatPanelProvider = ChatPanelContext.Provider;

/** One reply: a choice of the live menu, or a rating follow-up's answer. */
export interface ChatReply {
  id: string;
  /** Title (already translated). */
  label: string;
}

/** Props of {@link ChatChoices}. */
export interface ChatChoicesProps {
  replies: readonly ChatReply[];
  /** Called with the picked reply's id. */
  onPick: (id: string) => void;
  /** Title of the list sheet (the bubble's question). */
  title: string;
  /** Dimmed and not tappable: a newer question is waiting (only the latest one is active). */
  disabled?: boolean;
}

/**
 * One reply button: full bubble width, `--chat-reply` text (WhatsApp's accent-coloured reply
 * buttons), a hairline above it. Its keyboard focus ring is inset only (`--shadow-focus`
 * redefined on the button; the outer `--shadow-interactive` halo emptied): an outer ring would
 * be cut by the neighbouring buttons and spill past the bubble's edges.
 */
const replyStyle: CSSProperties &
  Record<'--shadow-focus' | '--shadow-interactive', string> = {
  width: '100%',
  height: 'auto',
  minHeight: 'var(--touch-target)',
  justifyContent: 'center',
  textAlign: 'center',
  color: 'var(--chat-reply)',
  fontWeight: 'var(--font-weight-medium)',
  borderRadius: 'var(--radius-none)',
  borderBlockStart: 'var(--border-hairline) solid var(--line-2)',
  '--shadow-focus': 'inset 0 0 0 var(--border-width) var(--ring)',
  // A transparent zero shadow, not `none`: it sits in a shadow list.
  '--shadow-interactive': '0 0 0 0 transparent',
};

/** The last reply closes the bubble: its bottom corners follow the bubble's (its focus ring too). */
const lastReplyStyle = {
  ...replyStyle,
  borderEndStartRadius: 'var(--radius-floating)',
  borderEndEndRadius: 'var(--radius-floating)',
};

/**
 * The replies' block, closing the bubble: the visitor's neutral surface under the bot's tinted
 * text (on the block, not the buttons: a ghost button keeps its hover tint), its bottom corners
 * the bubble's.
 */
const repliesStyle = {
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--chat-reply-background)',
  borderEndStartRadius: 'var(--radius-floating)',
  borderEndEndRadius: 'var(--radius-floating)',
} as const;

/** The list: inside the panel, above a scrim, from its bottom edge. */
const scrimStyle = {
  position: 'absolute',
  inset: 0,
  zIndex: 1,
  background: 'color-mix(in oklab, var(--foreground) 35%, transparent)',
} as const;

const sheetStyle = {
  position: 'absolute',
  insetInline: 0,
  insetBlockEnd: 0,
  zIndex: 2,
  maxHeight: '80%',
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--card)',
  color: 'var(--card-foreground)',
  borderStartStartRadius: 'var(--radius-floating)',
  borderStartEndRadius: 'var(--radius-floating)',
  paddingBlockEnd: 'env(safe-area-inset-bottom)',
  outline: 'none',
} as const;

const sheetHeaderStyle = {
  padding: 'var(--gap-sm) var(--gap-sm) var(--gap-sm) var(--gap-md)',
  flex: '0 0 auto',
} as const;

const sheetTitleStyle = { flex: '1 1 auto', minWidth: 0 } as const;

const rowsStyle = {
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  display: 'flex',
  flexDirection: 'column',
} as const;

/** A list row: full width, start-aligned, hairline above. */
const rowStyle = {
  width: '100%',
  height: 'auto',
  minHeight: 'var(--touch-target)',
  justifyContent: 'flex-start',
  textAlign: 'start',
  paddingInline: 'var(--gap-md)',
  borderRadius: 'var(--radius-none)',
  borderBlockStart: 'var(--border-hairline) solid var(--line-2)',
} as const;

const closeStyle = {
  width: 'var(--touch-target)',
  height: 'var(--touch-target)',
  padding: 0,
  justifyContent: 'center',
  flex: '0 0 auto',
} as const;

/**
 * Reply buttons (up to three) or one "see options" button and its list (more). Rendered inside
 * the bubble's card, under its text.
 */
export function ChatChoices({
  replies,
  onPick,
  title,
  disabled,
}: ChatChoicesProps) {
  const { t } = useChatShell().useTranslation('ai');
  const panel = useContext(ChatPanelContext);
  const [open, setOpen] = useState(false);

  if (getChoiceLayout(replies.length) === 'buttons') {
    return (
      <div role="group" style={repliesStyle}>
        {replies.map((reply, index) => (
          <Button
            key={reply.id}
            variant="ghost"
            wrap
            style={index === replies.length - 1 ? lastReplyStyle : replyStyle}
            disabled={disabled}
            onClick={() => onPick(reply.id)}
          >
            {reply.label}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <SheetPrimitive open={open} onOpenChange={setOpen}>
      <div style={repliesStyle}>
        <Button
          variant="ghost"
          icon={List}
          style={lastReplyStyle}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          {t('chatbot.options')}
        </Button>
      </div>
      <SheetPortalPrimitive container={panel}>
        <SheetOverlayPrimitive style={scrimStyle} />
        <SheetContentPrimitive
          side="bottom"
          style={sheetStyle}
          aria-describedby={undefined}
        >
          <Stack
            direction="row"
            gap="tight"
            align="center"
            style={sheetHeaderStyle}
          >
            <SheetTitlePrimitive asChild>
              <Text as="h3" level="body" weight="semibold" style={sheetTitleStyle}>
                {title}
              </Text>
            </SheetTitlePrimitive>
            <Button
              variant="ghost"
              intent="cancel"
              display="full"
              style={closeStyle}
              aria-label={t('chatbot.close')}
              onClick={() => setOpen(false)}
            />
          </Stack>
          <div role="list" style={rowsStyle}>
            {replies.map((reply) => (
              <div role="listitem" key={reply.id}>
                <Button
                  variant="ghost"
                  wrap
                  style={rowStyle}
                  onClick={() => {
                    setOpen(false);
                    onPick(reply.id);
                  }}
                >
                  {reply.label}
                </Button>
              </div>
            ))}
          </div>
        </SheetContentPrimitive>
      </SheetPortalPrimitive>
    </SheetPrimitive>
  );
}
