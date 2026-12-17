// packages/features/ai/src/chatbot/react/LazyChatWindow.ts

/**
 * @fileoverview The chat panel's lazy modules
 * @description The panel (`ChatWindow`: conversation UI, markdown) is a separate chunk, loaded
 * with the bot once the page is done loading, before the launcher shows (`ChatBotMount`). One
 * preloadable lazy component for the widget (render) and the mount (`preload()`), so both share
 * one request.
 *
 * @version 0.2.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { preloadableLazy } from '@donotdev/components';

/** The panel, loaded by `LazyChatWindow.preload()` before the launcher shows. */
export const LazyChatWindow = preloadableLazy(() => import('./ChatWindow'));

/**
 * The placeholder panel (same frame and size as the panel: the launcher shows it between the tap
 * and the real panel). Out of the page bundle with the panel's frame; loaded with the panel.
 */
export const LazyChatPanelShell = preloadableLazy(() =>
  import('./ChatPanelShell').then((m) => ({ default: m.ChatPanelShell }))
);
