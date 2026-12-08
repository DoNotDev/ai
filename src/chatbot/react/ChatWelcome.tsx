'use client';
// packages/features/ai/src/chatbot/react/ChatWelcome.tsx

/**
 * @fileoverview Chat welcome layout
 * @description The chat's opening screen (W7, owner 2026-12-05, after Convi): while the visitor
 * has not acted yet (`isWelcomeState`), the transcript shows, centred, the bot's avatar large
 * (the host's `avatar` at its `launcher` placement: the launcher is never on screen with the
 * panel), the bot's name (the window's title), the welcome text, its 👎 / 👍 pair under it (every
 * bot message can be rated, D8) and the root menu's replies as chips. Built only from what the
 * host and the tree already give: no app API. The first tap or typed message switches to the
 * normal transcript, where the welcome message is a bubble like any other (its menu folded to
 * the pick). Same layout on the phone (full screen) and the docked desktop panel.
 *
 * @version 0.1.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

import { Text } from '@donotdev/components';
import type { ChatOutput } from '@donotdev/core';

import type { ChatMessage } from '../types';
import { useChatbot } from '../useChatbot';
import { runChatbotCall } from './botRuntime';
import { ChatReplyChips } from './ChatChoices';
import { ChatTypingDots, LinkedText, RatingPair } from './ChatMessageView';
import type { ChatAnswerRating } from './ChatMessageView';
import { useChatShell } from './shell';
import type { ChatAvatar } from './types';

type ChatChoicesOutput = Extract<ChatOutput, { type: 'choices' }>;

/** Props of {@link ChatWelcome}. */
export interface ChatWelcomeProps {
  /** The bot messages so far (text and replies only: `isWelcomeState`). */
  messages: readonly ChatMessage[];
  avatar: ChatAvatar;
  /** The bot is working: the avatar speaks. */
  speaking: boolean;
  /** The bot's name (the window's title, translated). */
  name: string;
  /** A message's 👎 / 👍 pair (every bot message has one). */
  ratingOf: (message: ChatMessage) => ChatAnswerRating | undefined;
  /** Replies that cannot be picked now, by menu node id (disabled). */
  unavailable: Readonly<Record<string, readonly string[]>>;
  /** The bot is answering or a new tree is loading: chips disabled. */
  locked: boolean;
  /** Typing dots under the text (the bot is typing its next message). */
  typing: boolean;
  /** Phone layout (full screen, touch): touch-target chips; else the docked panel's 36px chips. */
  compact: boolean;
}

/**
 * The welcome column, centred in the panel, its content centred too. Compact enough for a docked
 * desktop panel (about 540px of log under a 120px avatar) and a phone: avatar, name, a two-part
 * welcome text, its 👎 / 👍 pair and four stacked chips fit (UAT 2026-12-05: the former spacing
 * overflowed by 116px). When it still overflows it reads from the top (the window never
 * bottom-follows the welcome).
 */
const welcomeStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 'var(--gap-sm)',
  paddingBlock: 'var(--gap-md)',
  textAlign: 'center',
} as const;
const avatarStyle = { display: 'flex' } as const;
const textStyle = { whiteSpace: 'pre-line', overflowWrap: 'anywhere' } as const;
const messageStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 2)',
} as const;
const chipsBlockStyle = { alignSelf: 'stretch' } as const;

/**
 * The welcome layout. Rendered inside the transcript's `role="log"` region, as one `article`
 * named by the bot's visible name.
 *
 * @param props - The welcome messages and the window's display props
 */
export function ChatWelcome({
  messages,
  avatar,
  speaking,
  name,
  ratingOf,
  unavailable,
  locked,
  typing,
  compact,
}: ChatWelcomeProps) {
  const tt = useChatbot('translate');
  const choose = useChatbot('choose');
  const { t } = useChatShell().useTranslation('ai');
  // The root menu: the last replies shown (a menu waits for the visitor), named by its question.
  let root: {
    choices: ChatChoicesOutput;
    title: string;
    messageId: string;
  } | null = null;
  for (const message of messages) {
    for (const [index, output] of message.outputs.entries()) {
      if (output.type !== 'choices') continue;
      const before = message.outputs[index - 1];
      root = {
        choices: output,
        title: before?.type === 'text' ? tt(before.text) : name,
        messageId: message.id,
      };
    }
  }

  return (
    <article style={welcomeStyle} data-actor="bot" data-chat-welcome="">
      <span style={avatarStyle} aria-hidden="true">
        {avatar({ speaking, open: true, placement: 'launcher', t })}
      </span>
      <Text as="h3" level="body" weight="semibold">
        {name}
      </Text>
      {messages.map((message) => {
        const rating = ratingOf(message);
        return (
          <div key={message.id} style={messageStyle}>
            {message.outputs.map((output, index) =>
              output.type === 'text' ? (
                <Text key={index} as="p" level="body" weight="normal" style={textStyle}>
                  <LinkedText text={tt(output.text)} />
                </Text>
              ) : null
            )}
            {rating ? <RatingPair rating={rating} /> : null}
          </div>
        );
      })}
      {typing ? <ChatTypingDots label={t('chatbot.status.typing')} /> : null}
      {root ? (
        <div style={chipsBlockStyle}>
          <ChatReplyChips
            replies={root.choices.choices.map((choice) => ({
              id: choice.id,
              label: tt(choice.label),
              disabled: unavailable[root.choices.nodeId]?.includes(choice.id) ?? false,
            }))}
            title={root.title}
            disabled={locked}
            compact={compact}
            onPick={(id) => {
              void runChatbotCall(() => choose(id, root.choices.nodeId, root.messageId));
            }}
          />
        </div>
      ) : null}
    </article>
  );
}
