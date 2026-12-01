'use client';
// packages/features/ai/src/chatbot/react/ChatMessageView.tsx

/**
 * @fileoverview Chat message view
 * @description Renders one transcript message the WhatsApp way: the assistant on the start side
 * in the brand's colour (`--chat-bubble-in`, default a light `--accent` tint: it speaks for the
 * brand), the visitor on the end side neutral (`--chat-bubble-out`, default the card colour: we
 * know nothing of the visitor), owner 2026-12-01. Each with
 * a soft `--shadow-sm`; consecutive messages of one sender grouped (small gap; the group's first
 * bubble has the tail: a square top corner and a small nib on the speaker's side); the time
 * inside each bubble at its bottom end, with the visitor's delivery ticks (clock, ✓ saved, ✓✓
 * answered). Choices attach under the bubble (reply buttons, or a list: `ChatChoices`), which
 * then takes the full row width (every menu bubble alike, however short its text); cards
 * stack under the message, one row each (at most
 * `CHAT_CARDS_MAX`). Bubbles have no menu and nothing on hover (owner 2026-12-01, C11b): the
 * text is plain selectable text, so the browser's own copy and the phone's text selection work;
 * screen readers get every message from the log. Typing dots (small, muted) while the bot works;
 * a lookup's pending line is read by screen readers only.
 * A visually hidden speaker heading names each message for screen readers.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ReactNode } from 'react';
import { Check, CheckCheck, Clock3 } from 'lucide-react';

import { Alert, VisuallyHidden } from '@donotdev/components';
import type {
  ChatAnswers,
  ChatOutput,
  ChatText,
} from '@donotdev/core';
import { CHAT_CARDS_MAX } from '@donotdev/core';

import type { ChatEngine, ChatMessage } from '../types';
import { ChatChoices } from './ChatChoices';
import type { ChatReply } from './ChatChoices';
import { ChatForm } from './ChatForm';
import type { ChatImageLabels } from './ChatImageField';
import { splitLinks } from './helpers';
import type { ChatMessageLayout, ChatTicks } from './helpers';
import { useChatShell } from './shell';
import type { ChatCardRenderer, ChatImageUploader } from './types';

/** Replies the window attaches under a message's last bubble (a rating follow-up's answers). */
export interface ChatFollowUpReplies {
  replies: readonly ChatReply[];
  onPick: (id: string) => void;
}

/** Props of {@link ChatMessageView}. */
export interface ChatMessageViewProps {
  message: ChatMessage;
  /** Its place in the transcript (sender group). */
  layout: ChatMessageLayout;
  /** Visitor messages: delivery ticks. */
  ticks?: ChatTicks;
  /** True for the message that holds the live menu or form. */
  active: boolean;
  engine: ChatEngine;
  cards: Readonly<Record<string, ChatCardRenderer>> | undefined;
  /** Translates a tenant text. */
  tt: (text: ChatText) => string;
  speaker: string;
  conversationId: string;
  uploadImage: ChatImageUploader | undefined;
  /** UI language (forms format numbers, bubbles format their time with it). */
  language: string;
  /** A rating follow-up's live replies (end rating, skip). */
  followUp?: ChatFollowUpReplies;
  /**
   * A newer question waits for the visitor: this message's choices or follow-up replies render
   * disabled until it is answered.
   */
  superseded?: boolean;
  /** Runs an engine call (or any async step), reporting errors at the UI boundary. */
  run: (call: () => Promise<void>) => void;
}

/** Bubble corner radius: the theme's floating-surface radius. */
const BUBBLE_RADIUS = 'var(--radius-floating)';
/** Gap above the first message of a sender group, and between grouped messages. */
const GROUP_GAP = 'var(--gap-sm)';
const GROUPED_GAP = 'calc(var(--gap-sm) / 4)';

/** One row of the transcript: the bubble on its sender's side. */
const rowBotStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 2)',
  alignSelf: 'flex-start',
  maxWidth: '85%',
} as const;

const rowUserStyle = {
  ...rowBotStyle,
  alignSelf: 'flex-end',
} as const;

/** Bubble card: text on top, attached reply buttons under it, clipped to the bubble's corners. */
const bubbleBase = {
  position: 'relative',
  minWidth: 0,
  borderRadius: BUBBLE_RADIUS,
  overflowWrap: 'anywhere',
  lineHeight: 'var(--line-height)',
  WebkitTouchCallout: 'none',
} as const;

const botBubbleStyle = {
  ...bubbleBase,
  background: 'var(--chat-bubble-in)',
  color: 'var(--card-foreground)',
  boxShadow: 'var(--shadow-sm)',
} as const;

const userBubbleStyle = {
  ...bubbleBase,
  background: 'var(--chat-bubble-out)',
  color: 'var(--card-foreground)',
  boxShadow: 'var(--shadow-sm)',
} as const;

/** The tail: a square top corner on the speaker's side, first bubble of a group only. */
const botTailStyle = { ...botBubbleStyle, borderStartStartRadius: 'var(--radius-none)' } as const;
const userTailStyle = { ...userBubbleStyle, borderStartEndRadius: 'var(--radius-none)' } as const;

/**
 * The tail's nib: a small right triangle outside the square corner, its flat side on the
 * bubble's top line (WhatsApp). Border triangle on logical sides: it mirrors in right-to-left.
 */
const NIB = 'var(--gap-sm)';
const nibBase = {
  position: 'absolute',
  insetBlockStart: 0,
  width: 0,
  height: 0,
  pointerEvents: 'none',
} as const;
const botNibStyle = {
  ...nibBase,
  insetInlineStart: `calc(-1 * ${NIB})`,
  borderBlockStart: `${NIB} solid var(--chat-bubble-in)`,
  borderInlineStart: `${NIB} solid transparent`,
} as const;
const userNibStyle = {
  ...nibBase,
  insetInlineEnd: `calc(-1 * ${NIB})`,
  borderBlockStart: `${NIB} solid var(--chat-bubble-out)`,
  borderInlineEnd: `${NIB} solid transparent`,
} as const;

/**
 * A bubble carrying reply buttons (WhatsApp interactive message) takes the row's full width,
 * however short its text ("Anything else?"): every menu bubble is as wide as the others and
 * its buttons span it.
 */
const rowBotRepliesStyle = { ...rowBotStyle, width: rowBotStyle.maxWidth } as const;
const BUBBLE_FILL = { flex: '1 1 auto' } as const;
const botRepliesStyle = { ...botBubbleStyle, ...BUBBLE_FILL } as const;
const botTailRepliesStyle = { ...botTailStyle, ...BUBBLE_FILL } as const;

const bubbleTextStyle = {
  padding: 'calc(var(--gap-sm) * 0.75) var(--gap-sm) calc(var(--gap-sm) * 0.75) var(--gap-sm)',
  whiteSpace: 'pre-line',
} as const;

/** Room at the end of the last line for the time (and ticks), WhatsApp's trick. */
const metaSpacerBotStyle = {
  display: 'inline-block',
  inlineSize: '3.75em',
  fontSize: 'var(--font-size-xs)',
} as const;
const metaSpacerUserStyle = { ...metaSpacerBotStyle, inlineSize: '5em' } as const;

/** Time and ticks, inside the bubble at its bottom end, small and muted. */
const metaStyle = {
  position: 'absolute',
  insetInlineEnd: 'var(--gap-sm)',
  insetBlockEnd: 'calc(var(--gap-sm) / 2)',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 4)',
  fontSize: 'var(--font-size-xs)',
  lineHeight: 1,
  color: 'var(--muted-foreground)',
  pointerEvents: 'none',
} as const;

/** The reply buttons' block sits under the text, inside the same bubble. */
const metaInTextStyle = { position: 'relative' } as const;

const tickIconStyle = { width: '1.15em', height: '1.15em' } as const;
const answeredTickStyle = { ...tickIconStyle, color: 'var(--primary)' } as const;

/** Guided questions: the visitor's answer, so on the visitor's side. */
const formStyle = {
  alignSelf: 'flex-end',
  width: '92%',
  padding: 'var(--gap-md)',
  borderRadius: BUBBLE_RADIUS,
  background: 'var(--card)',
  color: 'var(--card-foreground)',
} as const;

/**
 * Typing dots: the bot is working (a lookup, the typed-text router). One indicator, WhatsApp's:
 * small muted dots in a bot bubble; the header's status says "typing" in words.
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
 * Cards: the conversation's full width (owner 2026-12-01: dense results that use the width,
 * not the 85% bubble width), one per row. Never a side scroll (owner 2026-11-30): a carousel
 * shows one result and hides the others behind a swipe; stacked compact rows (like the shop's
 * routine steps) show every result at once.
 */
const cardRowStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'calc(var(--gap-sm) / 2)',
  alignSelf: 'stretch',
  width: '100%',
} as const;

const cardItemStyle = {
  borderRadius: BUBBLE_RADIUS,
  overflow: 'hidden',
  background: 'var(--card)',
} as const;

const linkStyle = { color: 'inherit', textDecoration: 'underline' } as const;

const articleBase = {
  display: 'flex',
  flexDirection: 'column',
  gap: GROUPED_GAP,
} as const;
const articleGroupStartStyle = { ...articleBase, marginBlockStart: GROUP_GAP } as const;
const articleGroupedStyle = { ...articleBase, marginBlockStart: GROUPED_GAP } as const;

/** Text with its URLs and e-mail addresses as links (no HTML is rendered from the text). */
function LinkedText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.kind === 'text' ? (
          part.value
        ) : (
          <a
            key={index}
            href={part.kind === 'email' ? `mailto:${part.value}` : part.value}
            target={part.kind === 'url' ? '_blank' : undefined}
            rel={part.kind === 'url' ? 'noopener noreferrer' : undefined}
            style={linkStyle}
          >
            {part.value}
          </a>
        )
      )}
    </>
  );
}

/** Three bouncing dots: the bot is typing. */
export function ChatTypingDots({ label }: { label: string }) {
  return (
    <span style={dotsStyle} role="img" aria-label={label}>
      {DOT_STYLES.map((style, index) => (
        <span key={index} style={style} />
      ))}
    </span>
  );
}

/**
 * The bot's typing dots in a bot bubble (with the tail when it starts a group): the only visible
 * indicator. `text` (a lookup's pending line) is for screen readers only, visually hidden.
 */
export function ChatTypingBubble({
  label,
  tail,
  text,
}: {
  label: string;
  tail: boolean;
  text?: string;
}) {
  return (
    <div style={tail ? dotsBubbleTailStyle : dotsBubbleStyle}>
      {tail ? <span style={botNibStyle} aria-hidden="true" /> : null}
      <ChatTypingDots label={label} />
      {text ? <VisuallyHidden>{text}</VisuallyHidden> : null}
    </div>
  );
}

/** Ticks of a visitor bubble, with their spoken name. */
function Ticks({ ticks }: { ticks: ChatTicks }) {
  const { t } = useChatShell().useTranslation('ai');
  const Icon = ticks === 'pending' ? Clock3 : ticks === 'saved' ? Check : CheckCheck;
  return (
    <>
      <Icon
        aria-hidden="true"
        style={ticks === 'answered' ? answeredTickStyle : tickIconStyle}
      />
      <VisuallyHidden>{t(`chatbot.ticks.${ticks}`)}</VisuallyHidden>
    </>
  );
}

/** Props of one bubble. */
interface BubbleProps {
  isUser: boolean;
  tail: boolean;
  /** Shown text (already translated). */
  text: string;
  time: string;
  ticks?: ChatTicks;
  /** Replies attached under the text. */
  replies?: ReactNode;
}

/** One text bubble: text, time and ticks inside; replies under. */
function Bubble({ isUser, tail, text, time, ticks, replies }: BubbleProps) {
  const base = isUser
    ? tail
      ? userTailStyle
      : userBubbleStyle
    : replies
      ? tail
        ? botTailRepliesStyle
        : botRepliesStyle
      : tail
        ? botTailStyle
        : botBubbleStyle;

  return (
    <div style={isUser ? rowUserStyle : replies ? rowBotRepliesStyle : rowBotStyle}>
      <div style={base}>
        {tail ? <span style={isUser ? userNibStyle : botNibStyle} aria-hidden="true" /> : null}
        <div style={metaInTextStyle}>
          <div style={bubbleTextStyle}>
            {isUser ? text : <LinkedText text={text} />}
            <span aria-hidden="true" style={isUser ? metaSpacerUserStyle : metaSpacerBotStyle} />
          </div>
          <span style={metaStyle}>
            <time>{time}</time>
            {ticks ? <Ticks ticks={ticks} /> : null}
          </span>
        </div>
        {replies}
      </div>
    </div>
  );
}

/** One transcript message. */
export function ChatMessageView({
  message,
  layout,
  ticks,
  active,
  engine,
  cards,
  tt,
  speaker,
  conversationId,
  uploadImage,
  language,
  followUp,
  superseded,
  run,
}: ChatMessageViewProps) {
  const { t } = useChatShell().useTranslation('ai');
  const isUser = message.actor === 'user';
  const time = new Date(message.at).toLocaleTimeString(language, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const { outputs } = message;
  const textIndexes = outputs.flatMap((output, index) =>
    output.type === 'text' || output.type === 'userText' ? [index] : []
  );
  const lastText = textIndexes[textIndexes.length - 1];
  const firstShown = outputs.findIndex((output) => output.type !== 'action');
  const imageLabels: ChatImageLabels = {
    choose: t('chatbot.image.choose'),
    remove: t('chatbot.image.remove'),
    uploading: t('chatbot.image.uploading'),
    limits: (types, size) => t('chatbot.image.limits', { types, size }),
    badType: (types) => t('chatbot.image.badType', { types }),
    tooLarge: (size) => t('chatbot.image.tooLarge', { size }),
    failed: t('chatbot.image.failed'),
  };

  /** The live menu's choices, when they follow output `index`. */
  const choicesAfter = (index: number) => {
    const next = outputs[index + 1];
    return next?.type === 'choices' && active ? next : null;
  };

  const liveChoices = (
    choices: Extract<ChatOutput, { type: 'choices' }>,
    title: string
  ) => (
    <ChatChoices
      replies={choices.choices.map((choice) => ({
        id: choice.id,
        label: tt(choice.label),
      }))}
      title={title}
      disabled={superseded}
      onPick={(id) => run(() => engine.choose(id))}
    />
  );

  const renderOutput = (output: ChatOutput, index: number) => {
    const tail = layout.groupStart && index === firstShown;
    switch (output.type) {
      case 'text':
      case 'userText': {
        const text = output.type === 'text' ? tt(output.text) : output.value;
        const choices = choicesAfter(index);
        const replies = choices
          ? liveChoices(choices, text)
          : followUp && index === lastText
            ? (
                <ChatChoices
                  replies={followUp.replies}
                  title={text}
                  disabled={superseded}
                  onPick={followUp.onPick}
                />
              )
            : undefined;
        return (
          <Bubble
            key={index}
            isUser={isUser}
            tail={tail}
            text={text}
            time={time}
            ticks={isUser ? ticks : undefined}
            replies={replies}
          />
        );
      }
      case 'choices': {
        // Attached to the text before it; alone (a menu without text) only while live, in a
        // bubble of the bot's row (same width limit as a text bubble).
        if (!active || outputs[index - 1]?.type === 'text') return null;
        return (
          <div key={index} style={rowBotRepliesStyle}>
            <div style={tail ? botTailRepliesStyle : botRepliesStyle}>
              {tail ? <span style={botNibStyle} aria-hidden="true" /> : null}
              {liveChoices(output, speaker)}
            </div>
          </div>
        );
      }
      case 'form':
        return (
          <div key={index} style={formStyle}>
            <ChatForm
              fields={output.fields}
              submit={output.submit}
              active={active}
              tt={tt}
              requiredLabel={t('chatbot.required')}
              conversationId={conversationId}
              upload={uploadImage}
              imageLabels={imageLabels}
              language={language}
              onSubmit={(answers: ChatAnswers) =>
                run(() => engine.submit(answers))
              }
            />
          </div>
        );
      case 'cards': {
        const Renderer = cards?.[output.kind];
        if (!Renderer) {
          throw new Error(
            `[ChatBot] no card renderer for kind "${output.kind}": pass it in the "cards" prop`
          );
        }
        return (
          <div key={index} style={cardRowStyle}>
            {output.items.slice(0, CHAT_CARDS_MAX).map((item, itemIndex) => (
              <div key={itemIndex} style={cardItemStyle}>
                <Renderer item={item} engine={engine} />
              </div>
            ))}
          </div>
        );
      }
      case 'action':
        return null;
      case 'pending':
        return (
          <ChatTypingBubble
            key={index}
            label={t('chatbot.status.typing')}
            tail={tail}
            text={output.text ? tt(output.text) : undefined}
          />
        );
      case 'error':
        return (
          <Alert key={index} variant="error" description={tt(output.text)} />
        );
    }
  };

  // A submit turn has no outputs: its answers stay visible in the (now disabled) form.
  if (outputs.length === 0) return null;

  return (
    <article
      style={layout.groupStart ? articleGroupStartStyle : articleGroupedStyle}
      data-actor={message.actor}
    >
      <VisuallyHidden>
        <h3>{speaker}</h3>
      </VisuallyHidden>
      {outputs.map(renderOutput)}
    </article>
  );
}
