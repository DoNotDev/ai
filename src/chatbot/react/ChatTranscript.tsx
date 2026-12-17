'use client';
// packages/features/ai/src/chatbot/react/ChatTranscript.tsx

/**
 * @fileoverview ChatTranscript (a stored conversation, read-only)
 * @description A stored conversation drawn as the visitor saw it: the stored turns rebuilt by the
 * store's own builders ({@link transcriptOf}: the server's answers as sent, buttons titled), each
 * message drawn by the widget's `ChatMessageView` with the app's card renderers and step
 * components (the registered host, `registerChatbotHost`), on the chat's wallpaper and scale.
 * Read-only: every button and thumb is off, nothing reaches the visitor's bot. A card kind the
 * reading app has no renderer for shows its items' labels in the bubble (`ChatMessageView` `transcript`),
 * it never throws. For an admin
 * screen (the chatbot console's inbox); loaded on demand through `ChatTranscript` of
 * `@donotdev/ai` (its own chunk: the widget's views stay out of the page's first load).
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';

import { generateUUID } from '@donotdev/core';
import type { ChatRating } from '@donotdev/core';

import { getChatbotHostHook } from '../host';
import { transcriptOf } from '../store/answers';
import type { CardOf, TranscriptEntry, TranscriptTurn } from '../store/answers';
import { chatScaleStyle } from './chatScale';
import { ChatMessageView } from './ChatMessageView';
import { CHAT_DEFAULT_TITLE, getMessageLayouts } from './helpers';
import { EDGE } from './panelFrame';
import { useChatShell } from './shell';

/** Props of {@link ChatTranscript}. */
export interface ChatTranscriptProps {
  /** The conversation's stored turns, in order (an admin read: `conversation`'s `turns`). */
  turns: readonly TranscriptTurn[];
  /**
   * The conversation's capability cards (an admin read: `conversation`'s `capabilities`, as the
   * visitor's list had them): button titles, done texts, browser capabilities.
   */
  cardOf: CardOf;
  /** Under a message: the reader's own action on it (e.g. improve a 👎 answer). */
  after?: (entry: TranscriptEntry) => ReactNode;
}

/** The chat's wallpaper and scale, outside the panel. */
const transcriptStyle = {
  ...chatScaleStyle,
  display: 'flex',
  flexDirection: 'column',
  padding: `var(--gap-sm) ${EDGE}`,
  background: 'var(--chat-wallpaper)',
  borderRadius: 'var(--radius-md)',
} as const;

/** The thumbs of a stored answer: shown as rated, never pressable. */
const keepRating = (_value: ChatRating | null): void => undefined;

/**
 * A stored conversation, read-only, as the visitor saw it.
 *
 * @param props - {@link ChatTranscriptProps}
 * @returns The transcript
 */
export function ChatTranscript({ turns, cardOf, after }: ChatTranscriptProps) {
  const [useHost] = useState(getChatbotHostHook);
  const host = useHost();
  const { t, language } = useChatShell().useTranslation('ai');
  const name = t(host.widget?.title ?? CHAT_DEFAULT_TITLE);
  const you = t('chatbot.you');
  const entries = transcriptOf(turns, cardOf, generateUUID);
  const layouts = getMessageLayouts(entries.map((entry) => entry.message));

  return (
    <div role="log" aria-label={name} style={transcriptStyle}>
      {entries.map((entry, index) => {
        const layout = layouts[index];
        if (!layout) return null;
        const { message, rating } = entry;
        return (
          // a transcript only grows (pages append): its index is the message's place
          <Fragment key={index}>
            <ChatMessageView
              message={message}
              layout={layout}
              ticks={message.actor === 'user' ? 'answered' : undefined}
              rating={
                rating === null ? undefined : { value: rating, onRate: keepRating, disabled: true }
              }
              locked
              transcript
              cards={host.cards}
              steps={host.steps}
              speaker={message.actor === 'user' ? you : name}
              language={language}
            />
            {after?.(entry)}
          </Fragment>
        );
      })}
    </div>
  );
}
