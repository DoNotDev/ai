// packages/features/ai/src/chatbot/LazyChatTranscript.ts

/**
 * @fileoverview The read-only transcript, loaded on demand
 * @description `ChatTranscript` (a stored conversation drawn as the visitor saw it, with the
 * widget's own message view and the app's card renderers) is its own chunk: the light entry
 * (`@donotdev/ai`) exports this lazy component, so a screen that shows a conversation (the
 * chatbot console's inbox) loads the widget's views only when it opens one. Render it under a
 * `Suspense`.
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { preloadableLazy } from '@donotdev/components';

import type { ChatTranscriptProps } from './react/ChatTranscript';

/**
 * A stored conversation, read-only, as the visitor saw it (`react/ChatTranscript.tsx`), loaded
 * on its first render or earlier by `ChatTranscript.preload()`.
 */
export const ChatTranscript = preloadableLazy<ChatTranscriptProps>(() =>
  import('./react/ChatTranscript').then((m) => ({ default: m.ChatTranscript }))
);
