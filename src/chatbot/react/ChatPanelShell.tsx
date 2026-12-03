'use client';
// packages/features/ai/src/chatbot/react/ChatPanelShell.tsx

/**
 * @fileoverview ChatPanelShell
 * @description The placeholder panel the launcher shows between the first tap and the real window
 * (the bot's code, the visitor's release and the window's own chunk load on intent). Same frame,
 * size and surfaces as the window (`panelFrame`): header with the avatar and a close button, the
 * transcript's wallpaper, so the real window takes over in place with no jump. Light: in the page
 * bundle.
 *
 * @version 0.1.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { Button, VisuallyHidden } from '@donotdev/components';

import { COMPACT_QUERY } from './helpers';
import {
  PANEL_CLASS,
  avatarSmallStyle,
  headerButtonStyle,
  headerCompactStyle,
  headerStyle,
  logFrameStyle,
  panelCompactStyle,
  panelDesktopStyle,
} from './panelFrame';
import { useChatShell } from './shell';
import type { ChatAvatar } from './types';
import { useMediaMatch } from './useMediaMatch';

const fillerStyle = { flex: '1 1 auto' } as const;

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
 * The window's frame while it loads: announced as busy, closable.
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
        <VisuallyHidden>{t('chatbot.busy')}</VisuallyHidden>
      </div>
    </div>
  );
}
