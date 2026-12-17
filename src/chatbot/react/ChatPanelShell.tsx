'use client';
// packages/features/ai/src/chatbot/react/ChatPanelShell.tsx

/**
 * @fileoverview ChatPanelShell
 * @description The placeholder panel the launcher shows between the press and the real window
 * (the window takes over once the server's first list is in, its header then final: usually at
 * once, the list being read in the background). Same frame,
 * size and surfaces as the window (`panelFrame`): header with the avatar and a close button, the
 * transcript's wallpaper with the bot's typing dots where the window draws them, and the typing
 * bar's height, so the real window takes over in place with no jump. Owner rule 2026-12-10: the
 * panel shows the typing dots or the final message, nothing in between. The typing dots
 * ({@link ChatTypingBubble}) are this module's, the window draws the same. Light: in the page
 * bundle.
 *
 * @version 0.2.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { Button, Stack, VisuallyHidden } from '@donotdev/components';

import { COMPACT_QUERY } from './helpers';
import {
  FIELD_HEIGHT,
  PANEL_CLASS,
  avatarSmallStyle,
  botBubbleStyle,
  botNibStyle,
  headerButtonStyle,
  headerCompactStyle,
  headerStyle,
  inputAreaStyle,
  logContentStyle,
  logFrameStyle,
  logStyle,
  panelCompactStyle,
  panelDesktopStyle,
  roundButtonStyle,
  typingRowStyle,
} from './panelFrame';
import { useChatShell } from './shell';
import type { ChatAvatar } from './types';
import { useMediaMatch } from './useMediaMatch';

const fillerStyle = { flex: '1 1 auto' } as const;

/**
 * Typing dots: the bot is working or typing its next message. One indicator, WhatsApp's: small
 * muted dots in a bot bubble; the header's status says "typing" in words.
 */
const dotsBubbleStyle = {
  ...botBubbleStyle,
  alignSelf: 'flex-start',
  display: 'inline-flex',
  alignItems: 'center',
  padding: 'var(--gap-sm) var(--gap-md)',
} as const;
const dotsBubbleTailStyle = {
  ...dotsBubbleStyle,
  borderStartStartRadius: 'var(--radius-none)',
} as const;
const dotsStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 2)',
  height: 'var(--icon-sm)',
} as const;
const dotBase = {
  width: 'calc(var(--gap-sm) / 2)',
  height: 'calc(var(--gap-sm) / 2)',
  borderRadius: 'var(--radius-full)',
  background: 'var(--muted-foreground)',
  opacity: 'var(--opacity-muted)',
  animation: 'bounce 1.2s var(--ease-in-out) infinite',
} as const;
const DOT_STYLES = [
  dotBase,
  { ...dotBase, animationDelay: '0.15s' },
  { ...dotBase, animationDelay: '0.3s' },
] as const;

/**
 * The typing bar's empty field (the window's field height, `FIELD_HEIGHT`: the dots stay in place
 * when the window takes over) and its round button, without their controls (the window's own).
 */
const fieldPlaceholderStyle = {
  flex: '1 1 auto',
  minHeight: FIELD_HEIGHT,
  borderRadius: 'calc(var(--chat-control) / 2)',
  background: 'var(--card)',
} as const;
const buttonPlaceholderStyle = {
  ...roundButtonStyle,
  background: 'var(--accent)',
} as const;

/**
 * The bot's typing dots in a bot bubble (with the tail when it starts a group): the only visible
 * loading indicator, in the window and in the placeholder panel.
 *
 * @param props - `label`: the dots' accessible name; `tail`: the bubble starts a group
 */
export function ChatTypingBubble({ label, tail }: { label: string; tail: boolean }) {
  return (
    <div style={tail ? dotsBubbleTailStyle : dotsBubbleStyle}>
      {tail ? <span style={botNibStyle} aria-hidden="true" /> : null}
      <span style={dotsStyle} role="img" aria-label={label}>
        {DOT_STYLES.map((style, index) => (
          <span key={index} style={style} />
        ))}
      </span>
    </div>
  );
}

/** Props of {@link ChatPanelShell}. */
export interface ChatPanelShellProps {
  /** Avatar renderer (header placement). */
  avatar: ChatAvatar;
  /** Id of the panel (the launcher's `aria-controls`). */
  panelId: string;
  /** Closes the panel. */
  onClose: () => void;
}

/**
 * The window's frame while it loads: announced as busy, closable, the typing dots where the
 * window's first message will be.
 *
 * @param props - Shell props
 */
export function ChatPanelShell({ avatar, panelId, onClose }: ChatPanelShellProps) {
  const { t } = useChatShell().useTranslation('ai');
  const compact = useMediaMatch(COMPACT_QUERY);
  return (
    <div
      id={panelId}
      role="status"
      aria-busy="true"
      className={PANEL_CLASS}
      style={compact ? panelCompactStyle : panelDesktopStyle}
    >
      <header style={compact ? headerCompactStyle : headerStyle}>
        <span style={avatarSmallStyle} aria-hidden="true">
          {avatar({ speaking: false, open: true, placement: 'header', t })}
        </span>
        <span style={fillerStyle} />
        <Button
          variant="ghost"
          intent="cancel"
          display="full"
          style={headerButtonStyle}
          aria-label={t('chatbot.close')}
          title={t('chatbot.close')}
          onClick={onClose}
        />
      </header>
      <div style={logFrameStyle}>
        <div style={logStyle}>
          <div style={logContentStyle}>
            <div style={typingRowStyle}>
              <ChatTypingBubble label={t('chatbot.status.typing')} tail />
            </div>
          </div>
        </div>
        <VisuallyHidden>{t('chatbot.busy')}</VisuallyHidden>
      </div>
      <div style={inputAreaStyle} aria-hidden="true">
        <Stack direction="row" gap="tight" align="end">
          <span style={fieldPlaceholderStyle} />
          <span style={buttonPlaceholderStyle} />
        </Stack>
      </div>
    </div>
  );
}
