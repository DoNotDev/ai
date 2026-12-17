'use client';
// packages/features/ai/src/chatbot/react/ChatLauncher.tsx

/**
 * @fileoverview ChatLauncher
 * @description The chat's launcher: the round avatar button (with its chat cue, busy dots and
 * unread count) and the teaser bubble above it, in the shell's bottom-end dock. Presentational
 * and light (no store calls, no panel): the framework's mount (`ChatBotMount`) renders it once the
 * bot's code is loaded, never before: a button on screen works (owner 2026-12-16). It fades in,
 * fixed over the page, so its arrival moves nothing.
 *
 * @version 0.2.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { useState } from 'react';
import { Bot, MessageCircleMore } from 'lucide-react';

import { Button, VisuallyHidden } from '@donotdev/components';

import { chatScaleStyle } from './chatScale';
import { useChatShell } from './shell';
import type { ChatAvatar } from './types';

/** Default launcher accessible name (the `ai` namespace). */
export const DEFAULT_LAUNCHER_LABEL = 'ai:chatbot.defaults.launcher';

/** The teaser bubble the running bot hands to the launcher, which draws it above itself. */
export interface ChatLauncherTeaser {
  /** Translated bubble text. */
  text: string;
  /** The visitor clicked the bubble: open the panel (on the teaser's topic). */
  onOpen: () => void;
  /** The visitor dismissed the bubble. */
  onDismiss: () => void;
}

/** Attribute on the launcher button: the panel gives focus back to it on close (`focusLauncher`). */
export const LAUNCHER_ATTRIBUTE = 'data-chatbot-launcher';

/** Moves keyboard focus to the launcher button, if one is on the page. */
export function focusLauncher(): void {
  document
    .querySelector<HTMLElement>(`[${LAUNCHER_ATTRIBUTE}]`)
    ?.focus();
}

/**
 * Launcher corner, in a bottom-end `Floating` (its offsets, header layer, and the C43 focus
 * reservation: a focused page element never hides under the launcher). The teaser bubble sits
 * above the launcher, never wider than a compact panel nor than Floating allows.
 */
const dockStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: 'var(--gap-sm)',
  maxInlineSize:
    'min(var(--panel-width-sm), calc(100% - var(--sidebar-width, 0px) - 2 * var(--floating-control-fixed-gutter)))',
} as const;

/**
 * Teaser: a chat bubble in an accent tint (`--chat-teaser`: read at a glance as the assistant
 * speaking, not page content; owner 2026-12-01), lifted off the page by `--shadow-md`, whose
 * square bottom-end corner and nib point at the launcher under it.
 */
const teaserStyle = {
  ...chatScaleStyle,
  position: 'relative',
  display: 'flex',
  alignItems: 'flex-start',
  maxWidth: '100%',
  marginBlockEnd: 'var(--gap-sm)',
  borderRadius: 'var(--radius-floating)',
  borderEndEndRadius: 'var(--radius-none)',
  background: 'var(--chat-teaser)',
  color: 'var(--card-foreground)',
  boxShadow: 'var(--shadow-md)',
} as const;

/** The nib under the teaser's square corner, toward the launcher (logical borders: mirrors in RTL). */
const teaserNibStyle = {
  position: 'absolute',
  insetBlockStart: '100%',
  insetInlineEnd: 0,
  width: 0,
  height: 0,
  borderBlockStart: 'var(--gap-sm) solid var(--chat-teaser)',
  borderInlineStart: 'var(--gap-sm) solid transparent',
  pointerEvents: 'none',
} as const;

/** The bubble text is the button: its label wraps (Button `wrap`) and takes the bubble's width. */
const teaserTextStyle = {
  flex: '1 1 auto',
  minWidth: 0,
  height: 'auto',
  justifyContent: 'flex-start',
  textAlign: 'start',
  paddingBlock: 'var(--gap-sm)',
  paddingInlineStart: 'var(--gap-md)',
  paddingInlineEnd: 0,
  borderRadius: 'inherit',
} as const;

/** The teaser's close: as small as the chat header's icon buttons. */
const teaserCloseStyle = {
  width: 'var(--chat-control)',
  height: 'var(--chat-control)',
  minHeight: 0,
  padding: 0,
  flex: '0 0 auto',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
} as const;

const launcherStyle = {
  padding: 0,
  borderRadius: 'var(--radius-full)',
  height: 'auto',
  minHeight: 0,
  lineHeight: 0,
} as const;

/** Unread count on the launcher's top end corner. */
const unreadStyle = {
  position: 'absolute',
  insetBlockStart: 0,
  insetInlineEnd: 0,
  minWidth: 'var(--icon-md)',
  height: 'var(--icon-md)',
  paddingInline: 'calc(var(--gap-sm) / 2)',
  borderRadius: 'var(--radius-full)',
  background: 'var(--destructive)',
  color: 'var(--destructive-foreground)',
  fontSize: 'var(--chat-meta)',
  fontWeight: 'var(--font-weight-semibold)',
  lineHeight: 'var(--icon-md)',
  textAlign: 'center',
  pointerEvents: 'none',
} as const;

/**
 * Chat cue on the launcher's bottom-start corner (the unread count has the top-end one): a speech
 * bubble with "…" (`--accent`, its dots `--accent-foreground`), so an avatar alone still reads as
 * "open a chat". Decorative: the launcher's label names it.
 * Scales with the launcher (28 %), never under an icon.
 */
const chatCueStyle = {
  position: 'absolute',
  insetBlockEnd: 0,
  insetInlineStart: 0,
  width: 'max(var(--icon-md), 28%)',
  aspectRatio: '1',
  borderRadius: 'var(--radius-full)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--accent)',
  color: 'var(--accent-foreground)',
  border: 'var(--border-width) solid var(--background)',
  boxShadow: 'var(--shadow-sm)',
  pointerEvents: 'none',
} as const;

/** Busy launcher: the cue's "…" as three small bouncing dots (the framework's `bounce` keyframes). */
const busyDotsStyle = { display: 'inline-flex', gap: '8%' } as const;
const busyDotBase = {
  width: 'calc(var(--gap-sm) / 3)',
  height: 'calc(var(--gap-sm) / 3)',
  borderRadius: 'var(--radius-full)',
  background: 'currentColor',
  animation: 'bounce 1.2s var(--ease-in-out) infinite',
} as const;
const BUSY_DOTS = [
  busyDotBase,
  { ...busyDotBase, animationDelay: '0.15s' },
  { ...busyDotBase, animationDelay: '0.3s' },
] as const;

/**
 * Round, lifted off the page (`--chat-launcher-shadow`, the page's text runs behind it); a mouse
 * pointing at it raises it (`--chat-launcher-shadow-hover`, 2px up): the hover feedback of a
 * floating button. Own tokens: a theme with near-invisible soft card shadows still shows the
 * launcher above the page (owner 2026-12-01, C20). It fades in (the shared `fade-in` keyframes). Reduced
 * motion: the global rule drops both, the lift then snaps.
 */
const launcherWrapStyle = {
  position: 'relative',
  display: 'inline-flex',
  borderRadius: 'var(--radius-full)',
  boxShadow: 'var(--chat-launcher-shadow)',
  animation: 'fade-in var(--dur-normal) var(--ease-in-out)',
  transition:
    'box-shadow var(--dur-fast) var(--ease-in-out), transform var(--dur-fast) var(--ease-in-out)',
} as const;
const launcherWrapHoverStyle = {
  ...launcherWrapStyle,
  boxShadow: 'var(--chat-launcher-shadow-hover)',
  transform: 'translateY(-2px)',
} as const;

const defaultAvatarStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  background: 'var(--primary)',
  color: 'var(--primary-foreground)',
} as const;
const defaultLauncherAvatarStyle = {
  ...defaultAvatarStyle,
  width: 'var(--size-avatar-lg, 3.5rem)',
  height: 'var(--size-avatar-lg, 3.5rem)',
} as const;
/**
 * Header avatar: the header's icon buttons' size (`--chat-control`, the bot's own scale), so the
 * header keeps one height in every frame. Never an app or removed token: an unresolved width left
 * the box `auto` and the 60% bot icon fell back to an SVG's default 300×150, a huge pill that
 * pushed the header's buttons out of the panel.
 */
const defaultHeaderAvatarStyle = {
  ...defaultAvatarStyle,
  width: 'var(--chat-control)',
  height: 'var(--chat-control)',
} as const;

/** The framework's avatar: the bot icon on the theme's primary color (decorative). */
export const defaultChatAvatar: ChatAvatar = ({ placement }) => (
  <span
    aria-hidden="true"
    style={
      placement === 'launcher'
        ? defaultLauncherAvatarStyle
        : defaultHeaderAvatarStyle
    }
  >
    <Bot size="60%" />
  </span>
);


/** Props of {@link ChatLauncher}. */
export interface ChatLauncherProps {
  /** Avatar renderer (launcher placement). */
  avatar: ChatAvatar;
  /** Accessible name of the button, translated (the unread count is added to it). */
  label: string;
  /** The bot is answering (a request runs): the avatar speaks. */
  speaking: boolean;
  /** The visitor's bot reloads after a user change: disabled, `aria-busy`, animated dots. */
  busy: boolean;
  /** Bot messages that arrived while the panel was closed. */
  unread: number;
  /** The panel is open (the launcher is normally not rendered then). */
  open: boolean;
  /** Teaser bubble above the launcher, or null. */
  teaser: ChatLauncherTeaser | null;
  /** Id of the panel the button controls. */
  panelId: string;
  /** The button was pressed. */
  onPress: () => void;
}

/**
 * The launcher and its teaser in the shell's dock.
 *
 * @param props - Launcher props
 */
export function ChatLauncher({
  avatar,
  label,
  speaking,
  busy,
  unread,
  open,
  teaser,
  panelId,
  onPress,
}: ChatLauncherProps) {
  const { Dock, useTranslation } = useChatShell();
  const { t } = useTranslation('ai');
  const [hovered, setHovered] = useState(false);
  // The launcher hides while the panel is open (no pointer leave): it comes back at rest.
  if (open && hovered) setHovered(false);
  return (
    <Dock style={dockStyle}>
      {teaser ? (
        <div style={teaserStyle}>
          <span style={teaserNibStyle} aria-hidden="true" />
          <Button
            variant="ghost"
            wrap
            style={teaserTextStyle}
            aria-controls={panelId}
            onClick={teaser.onOpen}
          >
            {teaser.text}
          </Button>
          <Button
            variant="ghost"
            intent="cancel"
            display="full"
            style={teaserCloseStyle}
            aria-label={t('chatbot.dismissTeaser')}
            onClick={teaser.onDismiss}
          />
        </div>
      ) : null}
      <span
        style={hovered ? launcherWrapHoverStyle : launcherWrapStyle}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') setHovered(true);
        }}
        onPointerLeave={() => setHovered(false)}
      >
        <Button
          {...{ [LAUNCHER_ATTRIBUTE]: '' }}
          variant="ghost"
          aria-expanded={open}
          aria-controls={panelId}
          aria-busy={busy || undefined}
          disabled={busy}
          aria-label={
            unread > 0
              ? `${label} (${t('chatbot.unread', { count: unread })})`
              : label
          }
          style={launcherStyle}
          onClick={onPress}
        >
          {avatar({ speaking, open, placement: 'launcher', t })}
        </Button>
        <span style={chatCueStyle} aria-hidden="true">
          {busy ? (
            <span style={busyDotsStyle}>
              {BUSY_DOTS.map((dot, index) => (
                <span key={index} style={dot} />
              ))}
            </span>
          ) : (
            <MessageCircleMore size="58%" strokeWidth={2.25} />
          )}
        </span>
        {busy ? <VisuallyHidden>{t('chatbot.busy')}</VisuallyHidden> : null}
        {unread > 0 ? (
          <span style={unreadStyle} aria-hidden="true">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </span>
    </Dock>
  );
}
