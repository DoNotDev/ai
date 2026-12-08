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
 * closes the list only). Every menu keeps its replies once answered (D5, owner 2026-12-04); an
 * answered menu folds to one line, its latest pick (« ✓ No, I'm just looking »), with a small
 * « Change answer » link that opens it again (W4, owner 2026-12-05: answered menus filled the
 * chat and could show two contradicting ticks); a reply that cannot be picked now (its condition
 * is false) is disabled. Keyboard (W6, W6b): each menu is a framework `Toolbar` (Radix Toolbar, WAI-ARIA
 * APG toolbar: one tab stop, entered on the reply last focused, else the first enabled one; arrows,
 * Home and End move inside it, Left and Right mirrored in right-to-left, disabled replies skipped);
 * a reopened menu puts the focus on its picked reply; a folded menu's only tab stop is its
 * « Change answer » link. The welcome layout's chips (`ChatReplyChips`, W7) are the same toolbar,
 * laid out as a wrapping row.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Check, List } from 'lucide-react';

import {
  Button,
  SheetContentPrimitive,
  SheetOverlayPrimitive,
  SheetPortalPrimitive,
  SheetPrimitive,
  SheetTitlePrimitive,
  Stack,
  Text,
  Toolbar,
  ToolbarButton,
  VisuallyHidden,
} from '@donotdev/components';

import { getChoiceLayout } from './helpers';
import { useChatShell } from './shell';

/** The chat panel element: the choice list opens inside it (null before it mounts). */
const ChatPanelContext = createContext<HTMLElement | null>(null);

/** Provides the chat panel element to the lists opened in it. */
export const ChatPanelProvider = ChatPanelContext.Provider;

/** One reply: a choice of a menu. */
export interface ChatReply {
  id: string;
  /** Title (already translated). */
  label: string;
  /**
   * The visitor's latest pick on this menu (one per menu): the menu folds to it, a check and a
   * tint; opened again (« Change answer »), it is the menu's tab stop.
   */
  picked?: boolean;
  /** Cannot be picked now (its condition is false on the current facts). */
  disabled?: boolean;
}

/** Props of {@link ChatChoices}. */
export interface ChatChoicesProps {
  replies: readonly ChatReply[];
  /** Called with the picked reply's id. */
  onPick: (id: string) => void;
  /** Title of the list sheet (the bubble's question). */
  title: string;
  /** Every reply dimmed and not tappable (the bot is answering, or a new tree is loading). */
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

/** A picked reply: a light tint of the reply colour over the replies' surface. */
const PICKED_TINT = 'color-mix(in oklab, var(--chat-reply) 12%, var(--chat-reply-background))';
const pickedReplyStyle = { ...replyStyle, background: PICKED_TINT };
const pickedLastReplyStyle = { ...lastReplyStyle, background: PICKED_TINT };

/**
 * A reply that cannot be picked now (its condition is false, or a past conversation's reply gone
 * from the tree): muted text, no pointer. The inline reply colour would otherwise hide the disabled
 * look.
 */
const UNAVAILABLE = { color: 'var(--muted-foreground)', cursor: 'default' } as const;

/** Every reply look, by position (last closes the bubble), picked mark and availability. */
const REPLY_STYLES = {
  inner: {
    plain: { on: replyStyle, off: { ...replyStyle, ...UNAVAILABLE } },
    picked: { on: pickedReplyStyle, off: { ...pickedReplyStyle, ...UNAVAILABLE } },
  },
  last: {
    plain: { on: lastReplyStyle, off: { ...lastReplyStyle, ...UNAVAILABLE } },
    picked: { on: pickedLastReplyStyle, off: { ...pickedLastReplyStyle, ...UNAVAILABLE } },
  },
} as const;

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
const pickedRowStyle = {
  ...rowStyle,
  background: 'color-mix(in oklab, var(--chat-reply) 12%, var(--card))',
} as const;
const ROW_STYLES = {
  plain: { on: rowStyle, off: { ...rowStyle, ...UNAVAILABLE } },
  picked: { on: pickedRowStyle, off: { ...pickedRowStyle, ...UNAVAILABLE } },
} as const;

const closeStyle = {
  width: 'var(--touch-target)',
  height: 'var(--touch-target)',
  padding: 0,
  justifyContent: 'center',
  flex: '0 0 auto',
} as const;

/**
 * An answered menu, folded (W4): one line on the replies' surface, the picked reply at the start
 * (a check, the reply colour, the picked tint), « Change answer » at the end. As tall as one reply.
 */
const foldedStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 'var(--gap-sm)',
  minHeight: 'var(--touch-target)',
  paddingInline: 'var(--gap-sm)',
  borderBlockStart: 'var(--border-hairline) solid var(--line-2)',
  background: PICKED_TINT,
  borderEndStartRadius: 'var(--radius-floating)',
  borderEndEndRadius: 'var(--radius-floating)',
} as const;
const foldedPickStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 2)',
  minWidth: 0,
  color: 'var(--chat-reply)',
  fontWeight: 'var(--font-weight-medium)',
} as const;
const foldedCheckStyle = { flex: '0 0 auto', width: 'var(--icon-sm)', height: 'var(--icon-sm)' } as const;
/** « Change answer »: a small muted text link (the link variant), its size the time's. */
const changeStyle = {
  flex: '0 0 auto',
  fontSize: 'var(--font-size-xs)',
  fontWeight: 'var(--font-weight-normal)',
} as const;

/** The welcome layout's chips (W7): a wrapping, centred row of pills on the replies' surface. */
const chipsStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: 'var(--gap-sm)',
} as const;
/**
 * A chip on the phone (touch): a reply's height (`--touch-target`), the full touch target.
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
} as const;
/**
 * A chip in the docked desktop panel (a pointer, little height): as tall as the header's icon
 * buttons (`0.75 * --touch-target`, 36px; WCAG 2.5.8 asks 24px), so four stacked chips fit the
 * welcome under a large avatar.
 */
const chipDockedStyle = {
  ...chipStyle,
  minHeight: 'calc(0.75 * var(--touch-target))',
  paddingBlock: 'calc(var(--gap-sm) / 2)',
} as const;
const OFF = { ...UNAVAILABLE, borderColor: 'var(--line-2)' } as const;
/** Every chip look, by layout (phone or docked panel) and availability. */
const CHIP_STYLES = {
  compact: { on: chipStyle, off: { ...chipStyle, ...OFF } },
  docked: { on: chipDockedStyle, off: { ...chipDockedStyle, ...OFF } },
} as const;

/** Data attribute marking the picked reply of a reopened menu (it takes the focus on reopen). */
const PICKED_ATTRIBUTE = 'data-chat-picked';

/**
 * Reply buttons (up to three) or one "see options" button and its list (more). Rendered inside
 * the bubble's card, under its text. Answered (a reply `picked`), the menu folds to that reply
 * and « Change answer »: the buttons come back (focus on the picked one), or the list opens;
 * a new pick folds it again.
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
  const [reopened, setReopened] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);
  /** « Change answer » was pressed: the reopened buttons take the focus (the link is gone). */
  const focusOnReopen = useRef(false);
  const picked = replies.find((reply) => reply.picked);
  const layout = getChoiceLayout(replies.length);

  useEffect(() => {
    if (!reopened || !focusOnReopen.current) return;
    focusOnReopen.current = false;
    groupRef.current
      ?.querySelector<HTMLElement>(`[${PICKED_ATTRIBUTE}]`)
      ?.focus({ preventScroll: true });
  }, [reopened]);

  const pick = (id: string) => {
    setReopened(false);
    onPick(id);
  };

  /** A reply's title; a picked one says so to screen readers too. */
  const replyTitle = (reply: ChatReply) =>
    reply.picked ? (
      <>
        {reply.label}
        <VisuallyHidden>{t('chatbot.picked')}</VisuallyHidden>
      </>
    ) : (
      reply.label
    );

  const sheet = (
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
                icon={reply.picked ? Check : undefined}
                style={ROW_STYLES[reply.picked ? 'picked' : 'plain'][reply.disabled ? 'off' : 'on']}
                disabled={reply.disabled}
                onClick={() => {
                  setOpen(false);
                  pick(reply.id);
                }}
              >
                {replyTitle(reply)}
              </Button>
            </div>
          ))}
        </div>
      </SheetContentPrimitive>
    </SheetPortalPrimitive>
  );

  if (picked && !reopened) {
    const folded = (
      <div style={repliesStyle}>
        <div style={foldedStyle}>
          <span style={foldedPickStyle}>
            <Check aria-hidden="true" style={foldedCheckStyle} />
            <span>{picked.label}</span>
            <VisuallyHidden>{t('chatbot.picked')}</VisuallyHidden>
          </span>
          <Button
            variant="link"
            style={changeStyle}
            aria-haspopup={layout === 'list' ? 'dialog' : undefined}
            // While the bot answers its replies would all be disabled: nothing to reopen yet.
            disabled={disabled}
            onClick={() => {
              if (layout === 'list') {
                setOpen(true);
                return;
              }
              focusOnReopen.current = true;
              setReopened(true);
            }}
          >
            {t('chatbot.changeAnswer')}
          </Button>
        </div>
      </div>
    );
    return layout === 'list' ? (
      <SheetPrimitive open={open} onOpenChange={setOpen}>
        {folded}
        {sheet}
      </SheetPrimitive>
    ) : (
      folded
    );
  }

  if (layout === 'buttons') {
    return (
      <Toolbar
        ref={groupRef}
        orientation="vertical"
        aria-label={title}
        style={repliesStyle}
      >
        {replies.map((reply, index) => {
          const last = index === replies.length - 1;
          return (
            <ToolbarButton asChild key={reply.id}>
              <Button
                data-chat-picked={reply.picked ? '' : undefined}
                variant="ghost"
                wrap
                icon={reply.picked ? Check : undefined}
                style={
                  REPLY_STYLES[last ? 'last' : 'inner'][reply.picked ? 'picked' : 'plain'][
                    reply.disabled ? 'off' : 'on'
                  ]
                }
                disabled={disabled || reply.disabled}
                onClick={() => pick(reply.id)}
              >
                {replyTitle(reply)}
              </Button>
            </ToolbarButton>
          );
        })}
      </Toolbar>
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
      {sheet}
    </SheetPrimitive>
  );
}

/**
 * The welcome layout's replies (W7): the root menu's choices as chips, a wrapping centred row,
 * every choice shown (no list sheet: the welcome has the room). One tab stop, arrows move inside
 * (the same APG toolbar as a menu's buttons, horizontal). Touch-target tall on the phone, 36px in
 * the docked desktop panel.
 */
export function ChatReplyChips({
  replies,
  onPick,
  title,
  disabled,
  compact,
}: ChatChoicesProps & {
  /** Phone layout (touch): chips at the full touch-target height; else 36px (docked panel). */
  compact: boolean;
}) {
  return (
    <Toolbar
      aria-label={title}
      style={chipsStyle}
    >
      {replies.map((reply) => (
        <ToolbarButton asChild key={reply.id}>
          <Button
            variant="ghost"
            wrap
            style={CHIP_STYLES[compact ? 'compact' : 'docked'][reply.disabled ? 'off' : 'on']}
            disabled={disabled || reply.disabled}
            onClick={() => onPick(reply.id)}
          >
            {reply.label}
          </Button>
        </ToolbarButton>
      ))}
    </Toolbar>
  );
}
