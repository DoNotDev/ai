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
 * inside each bubble at its bottom end, with the visitor's delivery ticks (clock, ✓ saved by the
 * server, ✓✓ answered). A message's buttons sit under it on the visitor's side (`ChatChoices`)
 * until one is pressed: the press is the visitor's own bubble with the pressed title, its pencil
 * brings the buttons back (D5). One message is one bubble (owner 2026-12-10): its own text and its
 * content's text share it, with « Anything else? » last on a completed write (`followUp`). A
 * message is drawn whole, as the store built it (owner rule 2026-12-10), its live part with it:
 * the open step as the bot's question with its choices (or the host's step component for its
 * format or field), [Passer] when optional and [Annuler]; the summary before a write as the
 * visitor's answers, each a bubble with its pencil, then [Envoyer] and [Annuler]; a capability asked
 * as one form (`ChatForm`); the buttons on offer. A text or number answer's pencil edits it in place, inside its bubble (✓ or Enter saves,
 * ✕ or Escape cancels; owner 2026-12-10); a choice's pencil reopens its step. Every bot message the
 * server numbered (`seq`) has a small 👎 / 👍 pair (D4, D8: icon buttons, `aria-pressed`, the
 * active one marked). A store error is a bot bubble with its text. Links are the bubble's anchors.
 * Cards stack under the message, one row each (at most {@link CHAT_CARDS_MAX}), each drawn by the
 * app's renderer with its buttons (`cards.actions` built from its row: a press runs the capability
 * like any button; none in a transcript); in a transcript
 * (`transcript`) a kind the reading app has no renderer for shows its items' labels (`name`,
 * `title`, else `id`) as lines of the bubble, the group's label first, instead of throwing. Bubbles have no
 * menu and nothing on hover (owner 2026-12-01, C11b): the text is plain selectable text, so the
 * browser's own copy and the phone's text selection work; screen readers get every message from
 * the log. A visually hidden speaker heading names each message for screen readers.
 *
 * @version 0.4.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, CheckCheck, Clock3, Pencil, ThumbsDown, ThumbsUp, X } from 'lucide-react';

import { Button, Textarea, VisuallyHidden } from '@donotdev/components';
import { AI_LIMITS } from '@donotdev/core';
import type {
  ChatMessage,
  ChatPress,
  ChatRating,
  ChatStepView,
  ChatSummaryLine,
} from '@donotdev/core';

import { cardActionsOf } from '../store/answers';
import { useChatbot } from '../useChatbot';
import { ChatChoices } from './ChatChoices';
import type { ChatReply } from './ChatChoices';
import { ChatForm } from './ChatForm';
import { ChatLinks, linkStyle } from './ChatLinks';
import { MAX_HEIGHT, fitHeight } from './ChatTextField';
import { FilePicker } from './FilePicker';
import { TOUCH_QUERY, invalidText, reportChatbotError, splitLinks, textsOf } from './helpers';
import type { ChatMessageLayout, ChatTicks } from './helpers';
import { BUBBLE_RADIUS, NIB, botBubbleStyle, botNibStyle, bubbleBase, nibBase } from './panelFrame';
import { useChatShell } from './shell';
import type { ChatCardRenderer, ChatStepRenderer } from './types';

/**
 * Most cards a message shows (`AI_LIMITS.CARDS_MAX`). A result's `cards.shown` asks for fewer;
 * the store already cut the items to it (`shownContent`).
 */
export const CHAT_CARDS_MAX = AI_LIMITS.CARDS_MAX;

/** The 👎 👍 pair of an answer (the `rate` capability), on its last bubble's time line. */
export interface ChatAnswerRating {
  /** The visitor's rating of this answer, null when none. */
  value: ChatRating | null;
  /** Rates the answer; `null` clears it (the active thumb tapped again). */
  onRate: (value: ChatRating | null) => void;
  /** Not tappable: the bot works (busy, a rating included) or the visitor's bot reloads. */
  disabled: boolean;
}

/** Props of {@link ChatMessageView}. */
export interface ChatMessageViewProps {
  message: ChatMessage;
  /** Its place in the transcript (sender group). */
  layout: ChatMessageLayout;
  /** Visitor messages: delivery ticks. */
  ticks?: ChatTicks;
  /** Messages with buttons: the index of the visitor's latest press; answered buttons hide. */
  picked?: number;
  /**
   * Messages with buttons: answered, but brought back by the pencil of its press (they show,
   * until one is pressed: the store's `reopened`).
   */
  reopened?: boolean;
  /** A press's bubble: its pencil brings the buttons back. */
  onEdit?: () => void;
  /** A summary answer edited in place was saved or cancelled (its field went: the window takes the focus). */
  onEditEnd?: () => void;
  cards: Readonly<Record<string, ChatCardRenderer>> | undefined;
  /** The host's step components, by the step's format or field name. */
  steps: Readonly<Record<string, ChatStepRenderer>> | undefined;
  speaker: string;
  /** UI language (bubbles format their time with it). */
  language: string;
  /** A numbered bot message: its 👎 👍 pair, on the last text bubble's time line. */
  rating?: ChatAnswerRating;
  /** The bot is answering: buttons and the pencil wait. */
  locked?: boolean;
  /**
   * A stored conversation read by someone else (the console's {@link ChatTranscript}): a card list
   * or group whose kind the reading app has no renderer for degrades to its items' labels inside
   * the bubble. The live widget leaves it off: a missing renderer there is a setup bug and throws.
   */
  transcript?: boolean;
}

/** A card item's label in a transcript with no renderer: its first string of `name`, `title`, `id`. */
function cardLabel(item: Readonly<Record<string, unknown>>): string[] {
  const label = [item.name, item.title, item.id].find(
    (value): value is string => typeof value === 'string' && value !== ''
  );
  return label === undefined ? [] : [label];
}

/**
 * A message's buttons: on the visitor's side, under the bot's bubble, over the panel's full width
 * (a bubble keeps its 85%; the pills are short and wrap in the order set in Script).
 */
const repliesRowStyle = {
  alignSelf: 'flex-end',
  maxWidth: '100%',
} as const;

/** Gap above the first message of a sender group (the visitor's live replies too), and between grouped messages. */
const GROUP_GAP = 'var(--gap-sm)';
const GROUPED_GAP = 'calc(var(--gap-sm) / 4)';

/**
 * The live replies (a step's, the summary's, the buttons on offer): the visitor's turn, so one
 * sender-group gap below the bot, as a typed answer; the whole line, so the actions stay in place.
 */
const liveRowStyle = {
  ...repliesRowStyle,
  width: '100%',
  marginBlockStart: GROUP_GAP,
} as const;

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

const userBubbleStyle = {
  ...bubbleBase,
  background: 'var(--chat-bubble-out)',
  color: 'var(--card-foreground)',
  boxShadow: 'var(--shadow-sm)',
} as const;

/** The tail: a square top corner on the speaker's side, first bubble of a group only. */
const botTailStyle = {
  ...botBubbleStyle,
  borderStartStartRadius: 'var(--radius-none)',
} as const;
const userTailStyle = {
  ...userBubbleStyle,
  borderStartEndRadius: 'var(--radius-none)',
} as const;

/** The visitor's nib (the bot's is `botNibStyle`, shared with the typing dots). */
const userNibStyle = {
  ...nibBase,
  insetInlineEnd: `calc(-1 * ${NIB})`,
  borderBlockStart: `${NIB} solid var(--chat-bubble-out)`,
  borderInlineEnd: `${NIB} solid transparent`,
} as const;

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
const metaSpacerUserStyle = {
  ...metaSpacerBotStyle,
  inlineSize: '5em',
} as const;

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
/** ✓✓ answered: the brand's accent, as the send button (WhatsApp's blue ticks). */
const answeredTickStyle = {
  ...tickIconStyle,
  color: 'var(--accent)',
} as const;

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


const articleBase = {
  display: 'flex',
  flexDirection: 'column',
  gap: GROUPED_GAP,
} as const;
const articleGroupStartStyle = {
  ...articleBase,
  marginBlockStart: GROUP_GAP,
} as const;
const articleGroupedStyle = {
  ...articleBase,
  marginBlockStart: GROUPED_GAP,
} as const;

/** A thumb's tap target (WCAG 2.5.8) and its glyph (the time's size, owner D8: small and muted). */
const THUMB_TARGET = '1.5rem';
const THUMB_ICON = 14;
/** The footer's start padding: the first glyph lines up with the text (the target's margin off). */
const THUMB_START = `calc(var(--gap-sm) - (${THUMB_TARGET} - ${THUMB_ICON}px) / 2)`;

/**
 * An answer's last line (owner sketch 2026-12-05, D8): 👎 👍 at the start, the time at the end,
 * inside the bubble under its text. No pill, no extra width.
 */
const answerFooterStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 'var(--gap-sm)',
  marginBlockStart: 'calc(-1 * var(--gap-sm) / 2)',
  paddingInline: `${THUMB_START} var(--gap-sm)`,
  paddingBlockEnd: 'calc(var(--gap-sm) / 4)',
} as const;
const ratingRowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 2)',
} as const;
/** The pair of an answer without a text bubble (a menu or cards alone): under it, at the start. */
const ratingAloneStyle = {
  display: 'flex',
  paddingInline: THUMB_START,
} as const;
/** Bare icons, small and muted (the time's size and colour); 24px targets (WCAG 2.5.8). */
const thumbStyle = {
  width: THUMB_TARGET,
  height: THUMB_TARGET,
  minHeight: 0,
  padding: 0,
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  color: 'var(--muted-foreground)',
} as const;
const thumbActiveStyle = { ...thumbStyle, color: 'var(--chat-reply)' } as const;
/** The four glyphs (outline, and filled once picked): built once, the icon's size set on it. */
const THUMB_GLYPHS = {
  up: {
    off: <ThumbsUp size={THUMB_ICON} aria-hidden="true" />,
    on: <ThumbsUp size={THUMB_ICON} fill="currentColor" aria-hidden="true" />,
  },
  down: {
    off: <ThumbsDown size={THUMB_ICON} aria-hidden="true" />,
    on: <ThumbsDown size={THUMB_ICON} fill="currentColor" aria-hidden="true" />,
  },
} as const;
/** The time on an answer's last line (in the flow, not over the text). */
const footerTimeStyle = {
  fontSize: 'var(--font-size-xs)',
  lineHeight: 1,
  color: 'var(--muted-foreground)',
} as const;
/** A pick's time and ticks on its last line, after the pencil. */
const footerMetaStyle = {
  ...footerTimeStyle,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'calc(var(--gap-sm) / 4)',
} as const;
/** The pencil of a pick: a rating thumb's glyph and target (owner 2026-12-09: small, in the bubble). */
const PENCIL_GLYPH = <Pencil size={THUMB_ICON} aria-hidden="true" />;
/** An answer edited in place: ✕ and ✓, the pencil's size and target (owner 2026-12-10). */
const CANCEL_GLYPH = <X size={THUMB_ICON} aria-hidden="true" />;
const SAVE_GLYPH = <Check size={THUMB_ICON} aria-hidden="true" />;

/** An answer edited in place: its bubble spans the row, the field fills it. */
const editRowStyle = { ...rowUserStyle, width: '85%' } as const;
const editBubbleStyle = { flex: '1 1 auto' } as const;
/** The field inside the bubble: the bubble's text look, growing to five lines, then scrolling. */
const editFieldStyle = {
  display: 'block',
  width: '100%',
  resize: 'none',
  maxHeight: MAX_HEIGHT,
  overflowY: 'hidden',
  padding: 0,
  font: 'inherit',
  lineHeight: 'var(--line-height)',
  color: 'inherit',
  background: 'transparent',
} as const;

/** An answer's 👎 👍; the active one tapped again clears the rating. */
function RatingPair({ rating }: { rating: ChatAnswerRating }) {
  const { t } = useChatShell().useTranslation('ai');
  const thumb = (value: ChatRating) => {
    const active = rating.value === value;
    const label = t(`chatbot.rating.${value}`);
    return (
      <Button
        variant="ghost"
        display="full"
        icon={THUMB_GLYPHS[value][active ? 'on' : 'off']}
        style={active ? thumbActiveStyle : thumbStyle}
        aria-label={label}
        title={label}
        aria-pressed={active}
        disabled={rating.disabled}
        onClick={() => rating.onRate(active ? null : value)}
      />
    );
  };
  return (
    <div role="group" aria-label={t('chatbot.rating.label')} style={ratingRowStyle}>
      {thumb('down')}
      {thumb('up')}
    </div>
  );
}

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

/** Ticks of a visitor bubble, with their spoken name. */
function Ticks({ ticks }: { ticks: ChatTicks }) {
  const { t } = useChatShell().useTranslation('ai');
  const Icon = ticks === 'pending' ? Clock3 : ticks === 'saved' ? Check : CheckCheck;
  return (
    <>
      <Icon aria-hidden="true" style={ticks === 'answered' ? answeredTickStyle : tickIconStyle} />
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
  /** The message's links, in its last text bubble after the text. */
  links?: NonNullable<ChatMessage['content']>['links'];
  time: string;
  ticks?: ChatTicks;
  /** A visitor's pick: its pencil, on the bubble's last line where an answer has its rating. */
  edit?: ReactNode;
  /** A summary answer edited in place: the field inside the bubble, ✕ ✓ on its last line. */
  editor?: AnswerEditorProps;
  /** An answer's last bubble: 👎 👍 on its time line. */
  rating?: ChatAnswerRating;
}

/** Props of {@link AnswerEditor}. */
interface AnswerEditorProps {
  /** The answer as the summary shows it: the field opens with it. */
  value: string;
  /** Accessible name (the step's title, translated). */
  label: string;
  /** Most characters of the answer (its step's, see `ChatbotAPI.textMax`). */
  maxLength: number;
  /** The bot works: ✓ and ✕ wait. */
  locked: boolean;
  /** ✓ or Enter: the new text. */
  onSave: (text: string) => void;
  /** ✕ or Escape: the answer as it was. */
  onCancel: () => void;
}

/**
 * A summary answer edited in place, inside its bubble (WhatsApp's, Discord's edit; owner
 * 2026-12-10): the text turns into a field holding it, focused, growing with its text; ✕ and ✓ on
 * the bubble's last line, as small as its pencil. Keys: Escape cancels (the window stays: it
 * ignores Escape from `[data-chat-edit]`); Enter saves and Shift+Enter adds a line on a desktop,
 * while on a touch screen Enter adds a line and ✓ saves (the typing bar's rule).
 */
function AnswerEditor({ value, label, maxLength, locked, onSave, onCancel, time }: AnswerEditorProps & { time: string }) {
  const { t } = useChatShell().useTranslation('ai');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // The answer this edit opened on (a later value is not this edit's).
  const [initial] = useState(value);

  // Opens on the answer, the caret at its end.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.value = initial;
    fitHeight(field);
    field.focus({ preventScroll: true });
    field.setSelectionRange(initial.length, initial.length);
  }, [initial]);

  const save = () => {
    const field = fieldRef.current;
    if (field && !locked) onSave(field.value);
  };

  return (
    <>
      <div style={bubbleTextStyle}>
        <Textarea
          ref={fieldRef}
          name="answer"
          bare
          aria-label={label}
          maxLength={maxLength}
          rows={1}
          style={editFieldStyle}
          data-chat-edit=""
          onInput={(event) => fitHeight(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onCancel();
            } else if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              !window.matchMedia(TOUCH_QUERY).matches
            ) {
              event.preventDefault();
              save();
            }
          }}
        />
      </div>
      <div style={answerFooterStyle}>
        <div style={ratingRowStyle}>
          <Button
            variant="ghost"
            display="full"
            icon={CANCEL_GLYPH}
            style={thumbStyle}
            aria-label={t('chatbot.step.cancel')}
            title={t('chatbot.step.cancel')}
            disabled={locked}
            onClick={onCancel}
          />
          <Button
            variant="ghost"
            display="full"
            icon={SAVE_GLYPH}
            style={thumbStyle}
            aria-label={t('chatbot.step.confirm')}
            title={t('chatbot.step.confirm')}
            disabled={locked}
            onClick={save}
          />
        </div>
        <time style={footerTimeStyle}>{time}</time>
      </div>
    </>
  );
}

/** One text bubble: text, time and ticks inside; an answer's rating or a pick's pencil on its last line. */
function Bubble({ isUser, tail, text, links, time, ticks, edit, editor, rating }: BubbleProps) {
  /** The text and its links; `end` (the time's room) closes its last line. */
  const body = (end?: ReactNode) => (
    <>
      {isUser ? text : <LinkedText text={text} />}
      {links ? <ChatLinks links={links} afterText={text !== ''} /> : null}
      {end}
    </>
  );

  const base = isUser
    ? tail
      ? userTailStyle
      : userBubbleStyle
    : tail
      ? botTailStyle
      : botBubbleStyle;

  return (
    <div style={editor ? editRowStyle : isUser ? rowUserStyle : rowBotStyle}>
      <div style={editor ? { ...base, ...editBubbleStyle } : base}>
        {tail ? <span style={isUser ? userNibStyle : botNibStyle} aria-hidden="true" /> : null}
        {editor ? (
          <AnswerEditor {...editor} time={time} />
        ) : rating ? (
          <>
            <div style={bubbleTextStyle}>{body()}</div>
            <div style={answerFooterStyle}>
              <RatingPair rating={rating} />
              <time style={footerTimeStyle}>{time}</time>
            </div>
          </>
        ) : edit ? (
          <>
            <div style={bubbleTextStyle}>{body()}</div>
            <div style={answerFooterStyle}>
              {edit}
              <span style={footerMetaStyle}>
                <time>{time}</time>
                {ticks ? <Ticks ticks={ticks} /> : null}
              </span>
            </div>
          </>
        ) : (
          <div style={metaInTextStyle}>
            <div style={bubbleTextStyle}>
              {body(<span aria-hidden="true" style={isUser ? metaSpacerUserStyle : metaSpacerBotStyle} />)}
            </div>
            <span style={metaStyle}>
              <time>{time}</time>
              {ticks ? <Ticks ticks={ticks} /> : null}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** One transcript message, drawn whole with its live part (a step, the summary, the buttons on offer). */
export function ChatMessageView({
  message,
  layout,
  ticks,
  cards,
  steps,
  speaker,
  language,
  picked,
  reopened = false,
  onEdit,
  onEditEnd,
  rating,
  locked = false,
  transcript = false,
}: ChatMessageViewProps) {
  const choose = useChatbot('choose');
  const cancel = useChatbot('cancel');
  const edit = useChatbot('edit');
  const { t } = useChatShell().useTranslation('ai');
  /** A multi-select step's options picked so far (a new step is a new message: it starts empty). */
  const [toggled, setToggled] = useState<readonly unknown[]>([]);
  /** A files step's files picked so far (camera or attach; sent with [Valider]). */
  const [files, setFiles] = useState<readonly File[]>([]);
  /** The summary answer edited in place (its field), or null. */
  const [editing, setEditing] = useState<string | null>(null);
  const isUser = message.actor === 'user';
  const live = message.live;
  const step = live?.step;
  // An edit in place lasts while its answer is on screen.
  if (editing !== null && !live?.summary?.some((line) => line.field === editing)) setEditing(null);
  const time = new Date(message.at).toLocaleTimeString(language, {
    hour: '2-digit',
    minute: '2-digit',
  });

  /** A pencil: a press's (brings its buttons back) or a summary answer's (edits it). */
  const pencil = (onClick: () => void) => (
    <Button
      variant="ghost"
      display="full"
      icon={PENCIL_GLYPH}
      style={thumbStyle}
      aria-label={t('chatbot.changeAnswer')}
      title={t('chatbot.changeAnswer')}
      disabled={locked}
      onClick={onClick}
    />
  );

  const error = message.error;
  const invalid = step?.invalid;
  // A store error is a bot bubble: the server's issues when it gave some, else its locale text. A
  // step asked again says why first (the store's reason, or the server's issue).
  const texts = error
    ? [message.text ?? t(`chatbot.error.${error}`)]
    : [
        ...(invalid === undefined ? [] : [invalidText(invalid, t)]),
        ...(live?.form ? [] : textsOf(message)),
        ...(live?.summary ? [t('chatbot.step.summary')] : []),
        ...(message.task && textsOf(message).length === 0 ? [t('chatbot.task')] : []),
        ...(message.followUp ? [t('chatbot.followUp')] : []),
      ];
  // One message, one bubble: its texts one per line, its links after them (links alone: one bubble).
  const links = message.content?.links ?? [];
  const cardList = message.content?.cards;
  const Renderer = cardList ? cards?.[cardList.kind] : undefined;
  // The group of a `search` answer (a brand) is a card of kind `group`, shown before the items.
  const group = message.content?.group ?? null;
  const GroupRenderer = group ? cards?.group : undefined;
  // A transcript read by an app without that kind's renderer shows the labels as plain lines of the
  // bubble; the live widget fails loud.
  const plainLines: string[] = [];
  if (cardList && !Renderer) {
    if (!transcript) {
      throw new Error(
        `[ChatBot] no card renderer for kind "${cardList.kind}": give it in the host's "cards"`
      );
    }
    plainLines.push(...cardList.items.slice(0, CHAT_CARDS_MAX).flatMap((item) => cardLabel(item)));
  }
  if (group && !GroupRenderer && !transcript) {
    throw new Error(`[ChatBot] no card renderer for kind "group": give it in the host's "cards"`);
  }
  // The group's card is drawn with the items' (a transcript with only one of the two shows its label).
  if (group && (!GroupRenderer || !Renderer)) plainLines.unshift(group.label);
  const bubbleText = [...texts, ...plainLines].join('\n');
  const bubbles = bubbleText !== '' ? [bubbleText] : links.length > 0 ? [''] : [];

  const actions = message.actions ?? [];
  // Hidden once answered (the press is the visitor's bubble), unless its pencil brought them back.
  const choices =
    actions.length > 0 && (picked === undefined || reopened) ? (
      <div style={repliesRowStyle}>
        <ChatChoices
          replies={actions.map((action, index) => ({
            id: String(index),
            label: action.title ?? action.name,
            picked: index === picked,
          }))}
          title={texts[0] ?? speaker}
          focusPicked={reopened}
          disabled={locked}
          onPick={(id) => {
            const index = Number(id);
            const action = actions[index];
            if (!action) return;
            choose({ kind: 'action', action, from: { messageId: message.id, index } }).catch(
              reportChatbotError
            );
          }}
        />
      </div>
    ) : null;

  /** A press of the live part: errors are the store's own messages; a rejection is a bug, logged. */
  const press = (choice: ChatPress) => {
    choose(choice).catch(reportChatbotError);
  };
  // The live replies, in one toolbar: the step's choices (unless the host draws the step), then the
  // actions' row: [Valider] (several answers), or [Passer] while an optional step has none,
  // [Envoyer] under the summary, [Réessayer] after a server failure, [Annuler].
  const StepRenderer = step ? steps?.[step.format ?? step.field] : undefined;
  const replies: { reply: ChatReply; run: () => void }[] = [];
  const stepActions: typeof replies = [];
  const act = (id: string, label: string, run: () => void, look?: ChatReply['look'], disabled = false) =>
    stepActions.push({ reply: { id, label, look, disabled }, run });
  /** What a step of several answers holds so far; null for any other step. */
  const held = !step || StepRenderer ? null : step.kind === 'multi' ? toggled : step.kind === 'files' ? files : null;
  const add = (id: string, label: string, run: () => void, on?: boolean) =>
    replies.push({ reply: { id, label, ...(on ? { picked: on } : {}) }, run });
  if (step && !StepRenderer) {
    if (step.kind === 'boolean') {
      add('yes', t('chatbot.step.yes'), () => press({ kind: 'option', value: true }));
      add('no', t('chatbot.step.no'), () => press({ kind: 'option', value: false }));
    }
    if (step.kind === 'enum') {
      step.options?.forEach((option, index) => {
        add(`option:${index}`, option.title, () => press({ kind: 'option', value: option.value }));
      });
    }
    if (step.kind === 'multi') {
      step.options?.forEach((option, index) => {
        const on = toggled.some((value) => Object.is(value, option.value));
        add(
          `option:${index}`,
          option.title,
          () =>
            setToggled(
              on
                ? toggled.filter((value) => !Object.is(value, option.value))
                : [...toggled, option.value]
            ),
          on
        );
      });
    }
    if (step.kind === 'files') {
      // each picked file is a picked reply (a press takes it back); the store checks them on [Valider]
      files.forEach((file, index) =>
        add(`file:${index}`, file.name, () => setFiles(files.filter((f) => f !== file)), true)
      );
    }
  }
  if (step && !step.required && !held?.length) act('skip', t('chatbot.step.skip'), () => press({ kind: 'skip' }));
  else if (held)
    act('confirm', t('chatbot.step.confirm'), () => press({ kind: 'option', value: held }), 'primary', held.length === 0);
  if (live?.summary) act('submit', t('chatbot.step.submit'), () => press({ kind: 'submit' }), 'primary');
  if (live?.retry) act('retry', t('chatbot.unavailable.retry'), () => press({ kind: 'retry' }));
  if (live?.cancel && !live.form) act('cancel', t('chatbot.step.cancel'), cancel, 'quiet');

  /** A text or number answer is edited in place; a choice (or a host's own step) reopens its step. */
  const inPlace = (line: ChatSummaryLine) =>
    (line.kind === 'text' || line.kind === 'number') && !steps?.[line.format ?? line.field];
  const endEdit = () => {
    setEditing(null);
    onEditEnd?.();
  };
  // The summary's answers: the visitor's bubbles, each with its pencil.
  const lines = live?.summary?.map((line, index) => (
    <article
      key={line.field}
      style={index === 0 ? articleGroupStartStyle : articleGroupedStyle}
      data-actor="user"
    >
      <VisuallyHidden>
        <h3>{t('chatbot.you')}</h3>
      </VisuallyHidden>
      <Bubble
        isUser
        tail={index === 0}
        text={`${line.title}: ${line.value}`}
        time={time}
        edit={pencil(() => {
          if (inPlace(line)) setEditing(line.field);
          else edit(line.field).catch(reportChatbotError);
        })}
        editor={
          line.field === editing
            ? {
                value: line.value,
                label: line.title,
                maxLength: line.textMax,
                locked,
                onSave: (text) => {
                  endEdit();
                  // the answer resent as the step's: checked, then the summary again
                  edit(line.field, text).catch(reportChatbotError);
                },
                onCancel: endEdit,
              }
            : undefined
        }
      />
    </article>
  ));

  const shown = bubbles.length > 0 || cardList !== undefined || choices !== null;
  if (!shown && !live) return null;

  return (
    <>
      {shown ? (
        <article
          style={layout.groupStart ? articleGroupStartStyle : articleGroupedStyle}
          data-actor={message.actor}
        >
          <VisuallyHidden>
            <h3>{speaker}</h3>
          </VisuallyHidden>
          {bubbles.map((text, index) => (
            <Bubble
              key={index}
              isUser={isUser}
              tail={layout.groupStart && index === 0}
              text={text}
              links={links.length > 0 && index === bubbles.length - 1 ? links : undefined}
              time={time}
              ticks={isUser ? ticks : undefined}
              edit={isUser && onEdit ? pencil(onEdit) : undefined}
              rating={index === bubbles.length - 1 ? rating : undefined}
            />
          ))}
          {cardList && Renderer ? (
            <div style={cardRowStyle}>
              {group && GroupRenderer ? (
                <div style={cardItemStyle}>
                  <GroupRenderer item={group.card} actions={[]} disabled={locked} />
                </div>
              ) : null}
              {cardList.items.slice(0, CHAT_CARDS_MAX).map((item, itemIndex) => (
                <div key={itemIndex} style={cardItemStyle}>
                  <Renderer
                    item={item}
                    actions={
                      transcript
                        ? []
                        : cardActionsOf(cardList.actions ?? [], item).map((action) => ({
                            title: action.title ?? action.name,
                            press: () => press({ kind: 'action', action }),
                          }))
                    }
                    disabled={locked}
                  />
                </div>
              ))}
            </div>
          ) : null}
          {choices}
          {rating && bubbles.length === 0 ? (
            <div style={ratingAloneStyle}>
              <RatingPair rating={rating} />
            </div>
          ) : null}
        </article>
      ) : null}
      {lines}
      {live?.form ? (
        <div style={liveRowStyle}>
          <ChatForm
            title={message.text ?? speaker}
            form={live.form}
            steps={steps}
            locked={locked}
            onFill={(field, value) => press({ kind: 'fill', field, value })}
            onSubmit={() => press({ kind: 'submit' })}
            onCancel={cancel}
          />
        </div>
      ) : null}
      {step && StepRenderer ? (
        <div style={liveRowStyle}>
          <StepRenderer
            step={step}
            answer={(value) => press({ kind: 'option', value })}
            disabled={locked}
          />
        </div>
      ) : null}
      {replies.length > 0 || stepActions.length > 0 ? (
        <div style={liveRowStyle}>
          <ChatChoices
            replies={replies.map((r) => r.reply)}
            actions={stepActions.map((a) => a.reply)}
            leading={
              step?.kind === 'files' && !StepRenderer ? (
                <FilePicker step={step} picked={files} locked={locked} onPick={(added) => setFiles([...files, ...added])} />
              ) : undefined
            }
            title={message.text ?? texts[0] ?? speaker}
            disabled={locked}
            onPick={(id) => [...replies, ...stepActions].find((r) => r.reply.id === id)?.run()}
          />
        </div>
      ) : null}
    </>
  );
}
