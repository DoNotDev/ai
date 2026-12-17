'use client';
// packages/features/ai/src/chatbot/react/ChatPanel.tsx

/**
 * @fileoverview Chat panel: the chat window's inside, in any frame
 * @description The chat panel of the app's bot, WhatsApp-like (owner, 2026-11-30), drawn in the
 * frame it is given (decision `2026-12-13-ai-admin-console` D19: one panel, two frames): the
 * window's sheet (`ChatWindow`, what visitors get) or a frame inline on a page
 * (`InlineChatPanel`: the admin console's test pane, under a `ChatbotRuntimeProvider`). Same
 * panel, same behaviour, same scale (`chatScaleStyle`, D12) in both: a test shows exactly what
 * visitors see. Its state (History, menus brought back, what was seen, dictation) is the store's,
 * read through `useChatbot` (owner 2026-12-15): a panel that remounts keeps it. Only what the
 * screen alone knows stays here: scroll pinning, the field's filled flag, the live announcement.
 *
 * A header (avatar, title on one line, a smaller status line "online", then History (when the
 * server lists the `history` capability), « New conversation », download (opt-in) and, in the
 * window, close as small icon buttons with tight gaps, hover titles only, no tooltip), the
 * transcript on a plain wallpaper (`--chat-wallpaper`; header and typing bar share one surface,
 * `--chat-bar`, no dividers) anchored to the bottom, with grouped bubbles, time and
 * ticks (no day pills) and a round `--accent` scroll-to-bottom button (the send button's size, in its column) whenever the log's bottom is out of
 * view, with the count of the bot's messages that arrived out of view (WhatsApp).
 * One shape, one loading (owner rule 2026-12-10): the panel draws `useChatbot('messages')`, each
 * bot turn whole as the store built it (`ChatMessageView`: its text, buttons, content, its step,
 * summary or buttons on offer), and the typing dots while `useChatbot('loading')` (a request
 * runs, or the next bot message waits for its typing time: 0.5-1.5 s by its length, owner
 * decisions 2026-12-02 and 2026-12-15). No other gate.
 * It opens on the latest message and keeps it in view while content grows (images loading, the
 * typing field growing) unless the visitor scrolled up. The typing bar is always there
 * (WhatsApp): a pill field and one round brand button in `--accent` (mic when empty and dictation exists, send
 * with text, stop while dictating with the words shown live); when typing is not open, the field
 * is disabled with a short
 * placeholder ("Choose an answer").
 * One layout, the transcript (W8, owner 2026-12-09): the opening is the bot's first message, typed
 * like any other, its buttons under it: the welcome, or the launcher's hint (with its own buttons)
 * when the panel was opened from it, never both.
 * A bot message's buttons sit on the visitor's side under it until one is pressed (every
 * unanswered set stays, D5); the press is the visitor's own bubble, its pencil brings the buttons
 * back; the scope buttons are the router's « not understood » replies' own buttons, shown the same
 * way; an answer or the welcome never gets them. Each
 * set of replies is one tab stop, arrows move inside it (W6). A step is the bot's question with
 * its answers as the same replies ([Passer] on an optional field, [Annuler] always); before a
 * write, the summary shows each answer as the visitor's bubble with its pencil, then [Envoyer] and
 * [Annuler]. A text or number answer's pencil makes its bubble's text editable in place (✓ or
 * Enter saves, ✕ or Escape cancels; the answer is resent as the step's and checked again); a
 * choice's pencil reopens its step. A completed write closes the send: the summary goes, the
 * result's bubble ends with « Anything else? », the result's follow-up buttons under it. One
 * message is one bubble. Every bot message the server numbered has a small
 * 👎 / 👍 pair (D4, D8: changeable, the active thumb tapped again clears it). While `loading`
 * every control is off: replies, pencils, thumbs, send, History's rows, the header's actions but
 * close; the typing field stays enabled and keeps its focus (and the phone its keyboard) through
 * send, typing dots and reply, its text waiting until the bot is done; the mic stays as ever
 * (shown while the field is empty). History
 * (owner 2026-12-07) lists the past conversations in the log and opens one read-only with its
 * ratings (still changeable), a back arrow at the header's start returns to the current one.
 * Typing closed by the conversation's message cap (`limitReached`) shows the typing limit notice
 * under the bar; the field takes at most `textMax` characters (an open report step's 4,000, else
 * the server's cap), growing to five lines then scrolling, its counter shown near the limit.
 * A bot that cannot run (`status` `error`: its list was not read) shows one line, the assistant
 * is unavailable right now, and a retry button (`retry`: the list read again) under the
 * messages; the typing field stays closed.
 *
 * Focus: it moves into the panel when it was lost (a pressed reply gone, the field opened or
 * closed) and, in the window, on every new turn wherever it was; inline on a page, the page's own
 * controls keep the focus they hold.
 *
 * @version 0.2.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject, UIEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Download,
  History as HistoryIcon,
  Mic,
  SendHorizontal,
  Square,
  SquarePen,
} from 'lucide-react';

import {
  Button,
  SheetTitlePrimitive,
  Text,
  VisuallyHidden,
  isRTLLanguage,
} from '@donotdev/components';
import { FEATURE_STATUS } from '@donotdev/core';
import type { ChatMessage, ChatPastConversation, ChatRating } from '@donotdev/core';

import { getChatbotHostHook, getChatbotLauncher } from '../host';
import { acted } from '../store/createStore';
import { useChatbot } from '../useChatbot';
import { defaultChatAvatar } from './ChatLauncher';
import { ChatMessageView } from './ChatMessageView';
import { ChatTypingBubble } from './ChatPanelShell';
import { ChatTextField } from './ChatTextField';
import {
  CHAT_DEFAULT_TITLE,
  TOUCH_QUERY,
  buildTranscript,
  chatDayKey,
  getAnnouncement,
  getChoicePicks,
  getMessageLayouts,
  getTicks,
  reportChatbotError,
  transcriptFileName,
} from './helpers';
import type { ChatAnnouncement } from './helpers';
import {
  EDGE,
  PANEL_CLASS,
  avatarSmallStyle,
  headerButtonStyle,
  headerCompactStyle,
  headerStyle,
  inputAreaStyle,
  logContentStyle,
  logFrameStyle,
  logStyle,
  panelInlineStyle,
  roundButtonStyle,
  typingRowGroupedStyle,
  typingRowStyle,
} from './panelFrame';
import { useChatShell } from './shell';
import type { ChatAvatar, ChatCardRenderer, ChatStepRenderer } from './types';
import { useDictation } from './useSpeech';

/** Scrolled this close (px) to the bottom counts as at the bottom. */
const AT_BOTTOM_SLOP = 48;

/** True when the log is scrolled to (or near) its bottom. */
const isAtBottom = (log: HTMLElement) =>
  log.scrollHeight - log.scrollTop - log.clientHeight < AT_BOTTOM_SLOP;

const titleBlockStyle = { flex: '1 1 auto', minWidth: 0 } as const;

/** Status line: one step under the title (WhatsApp: name 16px, status 13px). */
const statusStyle = { fontSize: 'var(--font-size-xs)' } as const;

/** Header actions: three small icon buttons, no gap (each still a 36px target: WCAG 2.2 SC 2.5.8). */
const headerActionsStyle = { display: 'flex', flex: '0 0 auto' } as const;

/** History's back arrow, mirrored in right-to-left (it points to the start side). */
const backButtonRtlStyle = {
  ...headerButtonStyle,
  transform: 'scaleX(-1)',
} as const;

/** History's list of past conversations: rows on the card surface, read from the top. */
const historyListStyle = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 'calc(var(--gap-sm) / 2)',
} as const;

/** History's heading and notices (empty, failed). */
const historyNoteStyle = { marginBlock: 'var(--gap-sm)' } as const;

/** The unavailable bot's line and its retry, stacked under the messages. */
const unavailableStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 'var(--gap-sm)',
  marginBlock: 'var(--gap-sm)',
} as const;

/** A History row: its day above its opening line, start-aligned. */
const historyRowStyle = {
  justifyContent: 'flex-start',
  textAlign: 'start',
  background: 'var(--card)',
  height: 'auto',
} as const;
const historyRowTextStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  minWidth: 0,
} as const;

/** Exactly the send button (no shadow of its own), in its column: `EDGE` from the end, like the typing bar's padding. */
const scrollDownStyle = {
  ...roundButtonStyle,
  position: 'absolute',
  insetInlineEnd: EDGE,
  insetBlockEnd: 'var(--gap-sm)',
} as const;

/** A notice under the typing bar (dictation unavailable, typing limit), on the same surface. */
const noticeStyle = {
  paddingInline: EDGE,
  paddingBlockEnd: 'var(--gap-sm)',
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

/** Saves `text` as a UTF-8 `.txt` file (client only, from a click). */
function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Moves focus into the panel: the live input on a pointer device,
 * else the log region (focusable, no ring). Never a reply button (a second Enter would pick it),
 * and never a field on a touch screen (`(pointer: coarse)`: the keyboard would pop over the
 * replies). Keyboard users reach the replies by Tab.
 *
 * @param panel - The panel's frame element
 */
export function focusInto(panel: HTMLElement): void {
  const target = window.matchMedia(TOUCH_QUERY).matches
    ? null
    : panel.querySelector<HTMLElement>(
        'textarea[data-chat-focus]:not(:disabled), [data-chat-focus]:not(:disabled)'
      );
  // preventScroll: focusing must never scroll the panel (it clips its overflow).
  (target ?? panel.querySelector<HTMLElement>('[role=log]') ?? panel).focus({
    preventScroll: true,
  });
}

/** Sets a field's value; `input` is dispatched so its height, counter and filled flag follow. */
function setFieldValue(field: HTMLTextAreaElement, value: string) {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Days between two local calendar days (`chatDayKey`). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00`) - Date.parse(`${from}T00:00:00`)) / 86_400_000);
}

/** How the panel looks: the app's host widget options and the launcher's avatar. */
export interface ChatPanelLook {
  /** Panel title, an i18n key (`ns:key`). */
  title: string;
  avatar: ChatAvatar;
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  /** The host's custom step components, by format or field name. */
  steps?: Readonly<Record<string, ChatStepRenderer>>;
  dictation: boolean;
  transcript: boolean;
}

/** Props of {@link ChatPanel}: its look and its frame (the bot is read through `useChatbot`). */
export interface ChatPanelProps extends ChatPanelLook {
  /**
   * Draws the frame around the panel's inside (header, transcript, typing bar). The panel's state
   * lives above it: a sheet that unmounts its content on close keeps it.
   */
  frame: (inside: ReactNode) => ReactNode;
  /** The frame's element: focus goes into it. */
  frameRef: RefObject<HTMLElement | null>;
  /** The frame is open: the avatar's state; focus follows the turns only then. */
  open: boolean;
  /**
   * In the window (a Radix sheet): `compact` is the phone's full screen (the header clears the
   * notch), `onClose` the header's close button; the title is the dialog's, and focus moves into
   * the panel on each new turn. Absent: inline on a page (a plain heading, no close, the page's
   * controls keep their focus).
   */
  sheet?: { compact: boolean; onClose: () => void };
}

/**
 * The chat panel, rendered from the bot's API (`useChatbot`, headless: the page's bot, or the
 * one a `ChatbotRuntimeProvider` gives): its complete messages, and the typing dots while
 * `loading`, in the frame it is given. Loading: every control but close and the typing field is
 * off, the field keeps its focus, sending waits.
 *
 * @param props - Look, frame and open state
 * @returns The framed panel
 */
export function ChatPanel({
  frame,
  frameRef,
  open,
  sheet,
  title,
  avatar,
  cards,
  steps,
  dictation,
  transcript,
}: ChatPanelProps) {
  const messages = useChatbot('messages');
  const loading = useChatbot('loading');
  const history = useChatbot('history');
  const send = useChatbot('send');
  const rate = useChatbot('rate');
  const restart = useChatbot('restart');
  const canType = useChatbot('canType');
  const textMax = useChatbot('textMax');
  const limitReached = useChatbot('limitReached');
  const ratings = useChatbot('ratings');
  const status = useChatbot('status');
  const historyView = useChatbot('historyView');
  const seen = useChatbot('seen');
  const see = useChatbot('see');
  const reopened = useChatbot('reopened');
  const reopen = useChatbot('reopen');
  const retry = useChatbot('retry');
  const { t, language } = useChatShell().useTranslation('ai');
  const name = t(title);
  const [announcement, setAnnouncement] = useState('');
  const [filled, setFilled] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const logRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const announced = useRef<string | null>(null);
  /** Pinned to the bottom: the log follows new and growing content until the visitor scrolls up. */
  const atBottomRef = useRef(true);
  /**
   * History's list is shown (set on every render): the log reads from the top then, it never
   * follows the bottom (that rule is the transcript's).
   */
  const fromTopRef = useRef(false);
  /** The log's scroll position at its last scroll event: tells a scroll up from one down. */
  const lastScrollTop = useRef(0);
  /** The field's text when dictation started: the live words are appended to it. */
  const dictationBase = useRef('');

  /**
   * The log's ref (stable: React re-attaches a new callback on every render). The log mounts with
   * the panel (every open: Radix mounts the panel's content on open): it starts at the latest
   * message, pinned. Then a `ResizeObserver` on the log (the typing field grows, the keyboard
   * opens) and on its content (an image loads, result cards) keeps the latest message in view
   * while pinned; scrolled up, it re-measures, so the scroll-to-bottom button shows.
   */
  const [attachLog] = useState(() => (log: HTMLDivElement | null) => {
    logRef.current = log;
    if (!log) return;
    log.scrollTop = log.scrollHeight;
    lastScrollTop.current = log.scrollTop;
    atBottomRef.current = true;
    setAtBottom(true);
    const observer = new ResizeObserver(() => {
      if (fromTopRef.current) {
        const bottom = isAtBottom(log);
        atBottomRef.current = bottom;
        setAtBottom(bottom);
        return;
      }
      if (atBottomRef.current) {
        log.scrollTop = log.scrollHeight;
        return;
      }
      const bottom = isAtBottom(log);
      atBottomRef.current = bottom;
      setAtBottom(bottom);
    });
    observer.observe(log);
    if (log.firstElementChild) observer.observe(log.firstElementChild);
    return () => {
      observer.disconnect();
      logRef.current = null;
    };
  });

  // The typing bar is always there; typing is open when the store takes text (`canType`: while
  // loading, as shown; sending waits for the bot), at most `textMax` characters (the server's
  // cap). The sent text itself leaves the field at once (`sendTyped`).
  const dictationState = useDictation(
    dictation && canType,
    language,
    (text) => {
      const field = inputRef.current;
      if (!field) return;
      const base = dictationBase.current;
      field.value = base === '' ? text : `${base} ${text}`;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus({ preventScroll: true });
    },
    reportChatbotError
  );

  const lastMessage = messages.at(-1);
  // The latest press of each answered menu (D5, W4): its buttons hide, its press carries the pencil.
  const picks = getChoicePicks(messages);
  // The History list reads from its top: the log never follows its bottom.
  fromTopRef.current = historyView?.at === 'list';
  const layouts = getMessageLayouts(messages);
  // The last message the transcript shows: the typing dots group with it.
  const shown = messages.filter((_, index) => layouts[index] !== null);
  const lastShown = shown.at(-1);
  // Seen up to the bottom (the store's `seen`: a remount keeps it). Its message not shown (none
  // yet, a new conversation): nothing is new yet.
  const seenAt = shown.findIndex((message) => message.id === seen);
  const seenStale = seenAt === -1 || (atBottom && seenAt !== shown.length - 1);
  const lastShownId = lastShown?.id;
  useEffect(() => {
    if (seenStale && lastShownId !== undefined) see(lastShownId);
  }, [seenStale, lastShownId, see]);
  // Bot messages shown since the visitor last saw the bottom (the current conversation only).
  const unread =
    atBottom || seenStale || historyView !== null
      ? 0
      : shown.slice(seenAt + 1).filter((message) => message.actor === 'bot').length;

  // The turn on screen once ready (one key: focus and scroll follow it).
  const liveKey = loading ? null : (lastMessage?.id ?? null);

  // Focus stays where the visitor is (the typing field, a reply they tabbed to). It moves into the
  // panel only when it was lost: a pressed reply unmounted, the input opened or closed (the
  // window's first focus on open is Radix's `onOpenAutoFocus`: it mounts the panel a render after
  // `open`). Inline on a page, the page's own controls keep the focus they hold.
  const inline = sheet === undefined;
  useEffect(() => {
    if (!open) return;
    const element = frameRef.current;
    if (!element) return;
    const held = document.activeElement;
    if (
      held instanceof HTMLElement &&
      element.contains(held) &&
      held !== element &&
      held.getAttribute('role') !== 'log'
    ) {
      return;
    }
    if (inline && held instanceof HTMLElement && held !== document.body && !element.contains(held))
      return;
    focusInto(element);
  }, [open, liveKey, canType, frameRef, inline]);

  // Typing closed (buttons only, a blocked visitor): the field empties, its next opening starts blank.
  useEffect(() => {
    if (canType) return;
    const field = inputRef.current;
    if (field && field.value !== '') {
      field.value = '';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setFilled(false);
  }, [canType]);

  // Newest message in view when the visitor is at the bottom or just wrote; else the
  // scroll-to-bottom button shows (WhatsApp keeps the reader where they are). Content that grows
  // later (images) is followed by the log's observer (`attachLog`).
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    if (atBottomRef.current || lastMessage?.actor === 'user') {
      log.scrollTop = log.scrollHeight;
      atBottomRef.current = true;
    }
  }, [lastMessage?.id, liveKey, loading]);

  // History: the list opens at its top, a past conversation at its latest message; back on the
  // current conversation, at its latest message.
  const historyAt = historyView?.at ?? null;
  const historyLoaded = historyView?.at !== 'list' || historyView.rows !== null;
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    log.scrollTop = historyAt === 'list' ? 0 : log.scrollHeight;
    atBottomRef.current = historyAt !== 'list';
    setAtBottom(true);
  }, [historyAt, historyLoaded]);

  // One polite live region: announce a bot message once it shows.
  const next: ChatAnnouncement | null = getAnnouncement(messages, loading);
  useEffect(() => {
    if (!next || next.id === announced.current) return;
    announced.current = next.id;
    setAnnouncement(t('chatbot.newMessage', { title: name, text: next.texts.join(' ') }));
  });

  // Only the visitor scrolling up unpins the log; reaching the bottom pins it again. The event of
  // the log's own scroll to the bottom can arrive after more content was added (a follow-up
  // message, an image): not at the bottom then, but not scrolled up, so it stays pinned and the
  // observer follows the new content.
  const onLogScroll = (event: UIEvent<HTMLDivElement>) => {
    const log = event.currentTarget;
    const up = log.scrollTop < lastScrollTop.current;
    lastScrollTop.current = log.scrollTop;
    // History's list never follows its bottom: only where the visitor is counts.
    const pinned = fromTopRef.current
      ? isAtBottom(log)
      : isAtBottom(log) || (atBottomRef.current && !up);
    atBottomRef.current = pinned;
    setAtBottom(pinned);
  };

  const scrollDown = () => {
    const log = logRef.current;
    if (!log) return;
    // Pinned from the press: content arriving during the smooth scroll is followed too.
    atBottomRef.current = true;
    setAtBottom(true);
    log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' });
  };

  const focusLog = () => logRef.current?.focus({ preventScroll: true });

  const sendTyped = () => {
    const field = inputRef.current;
    // Typed while the bot works: the text waits in the field until the bot is done.
    if (!field || !canType || loading) return;
    const text = field.value.trim();
    if (text === '') {
      field.focus({ preventScroll: true });
      return;
    }
    // The field empties at once (WhatsApp: the bubble is the feedback, no duplicate text).
    setFieldValue(field, '');
    send(text).catch(reportChatbotError);
  };

  const startDictation = () => {
    if (dictationState.status === 'idle') {
      dictationBase.current = inputRef.current?.value.trimEnd() ?? '';
    }
    dictationState.toggle();
  };

  // « New conversation »: nothing to restart until the visitor acted (a press, a typed message).
  const nothingNew = !acted(messages);
  const newDisabled = loading || nothingNew;
  const startNew = (): void => {
    // the store shows the new conversation (History, if open, closes)
    restart().then(() => {
      // The button is disabled now (nothing to restart): focus goes back into the panel.
      const element = frameRef.current;
      if (element) focusInto(element);
    }, reportChatbotError);
  };

  const saveTranscript = () => {
    history?.close();
    const text = buildTranscript(messages, {
      botName: name,
      youName: t('chatbot.you'),
      results: (count) => t('chatbot.transcript.results', { count }),
      time: (iso) =>
        new Date(iso).toLocaleString(language, {
          dateStyle: 'short',
          timeStyle: 'short',
        }),
    });
    downloadText(transcriptFileName(name, new Date().toISOString(), language), text);
  };

  const rtl = isRTLLanguage(language);
  const today = chatDayKey(new Date().toISOString());
  const dayLabel = (iso: string) => {
    const gap = daysBetween(chatDayKey(iso), today);
    if (gap === 0) return t('chatbot.today');
    if (gap === 1) return t('chatbot.yesterday');
    return new Date(iso).toLocaleDateString(language, { dateStyle: 'medium' });
  };

  /**
   * A bot message the server numbered: its 👎 / 👍 pair (the `rate` capability), off like every
   * control while loading (a rating is a call too).
   */
  const ratingOf = (message: ChatMessage) =>
    message.actor === 'bot' && message.seq !== undefined
      ? {
          value: ratings[message.id] ?? null,
          onRate: (value: ChatRating | null) => {
            rate(message.id, value).catch(reportChatbotError);
          },
          disabled: loading,
        }
      : undefined;

  /** An answer of the past conversation shown: rated in its own context, shown once recorded. */
  const pastRatingOf =
    (pastRatings: Readonly<Record<string, ChatRating>>) => (message: ChatMessage) => {
      const seq = message.seq;
      return history && message.actor === 'bot' && seq !== undefined
        ? {
            value: pastRatings[message.id] ?? null,
            onRate: (value: ChatRating | null) => {
              history.rate(seq, value).catch(reportChatbotError);
            },
            disabled: loading,
          }
        : undefined;
    };

  /** An answer edited in place ended: its field went, focus goes back into the panel. */
  const endEdit = () => {
    const element = frameRef.current;
    if (element) focusInto(element);
  };

  /**
   * Messages as transcript bubbles, each drawn whole by `ChatMessageView`: the current
   * conversation's (a press's pencil brings its menu back), or a past one's (read-only).
   */
  const renderMessages = (
    list: readonly ChatMessage[],
    view: {
      editable: boolean;
      locked: boolean;
      ratingOf: (message: ChatMessage) => ReturnType<typeof ratingOf>;
    }
  ): ReactNode[] => {
    const listLayouts = getMessageLayouts(list);
    /** A menu's latest press → that menu (its pencil brings the menu's buttons back). */
    const menuOfPick = new Map([...picks].map(([menuId, pick]) => [pick.messageId, menuId]));
    return list.map((message, index) => {
      const layout = listLayouts[index];
      if (!layout) return null;
      const isUser = message.actor === 'user';
      const menuId = view.editable ? menuOfPick.get(message.id) : undefined;
      return (
        <ChatMessageView
          key={message.id}
          message={message}
          layout={layout}
          ticks={isUser ? getTicks(list, index) : undefined}
          picked={view.editable ? picks.get(message.id)?.index : undefined}
          reopened={reopened.includes(message.id)}
          onEdit={menuId === undefined ? undefined : () => reopen(menuId)}
          onEditEnd={endEdit}
          rating={view.ratingOf(message)}
          locked={view.locked}
          cards={cards}
          steps={steps}
          speaker={isUser ? t('chatbot.you') : name}
          language={language}
        />
      );
    });
  };

  /** A History row's opening line: the first thing said in it. */
  const openingLine = (row: ChatPastConversation): string => {
    const first = row.messages[0];
    return first?.text ?? first?.reply ?? '';
  };

  const listening = dictationState.status === 'listening';
  const dictationBusy =
    dictationState.status === 'installing' || dictationState.status === 'checking';
  // The mic stays while typing is closed (disabled), so the button never swaps icon on open.
  const micShown = dictation && dictationState.available && !filled;
  // Before the first list the field waits with its usual placeholder (no text swap on open).
  const typingPlaceholder =
    !canType && status === FEATURE_STATUS.READY
      ? t('chatbot.typeClosed')
      : t('chatbot.typePlaceholder');
  const roundLabel = listening
    ? t('chatbot.dictation.stop')
    : micShown
      ? t('chatbot.dictation.start')
      : t('chatbot.send');
  // The bot cannot run (its list was not read): one line and a retry, once nothing is loading
  // (a retry shows the typing dots, then the welcome or the line again).
  const unavailable = status === FEATURE_STATUS.ERROR && !loading && historyView === null;

  return frame(
    <>
      <header style={sheet?.compact ? headerCompactStyle : headerStyle}>
        {historyView !== null ? (
          <Button
            variant="ghost"
            display="full"
            icon={ArrowLeft}
            style={rtl ? backButtonRtlStyle : headerButtonStyle}
            aria-label={t('chatbot.history.back')}
            title={t('chatbot.history.back')}
            disabled={loading}
            onClick={() => history?.close()}
          />
        ) : null}
        <span style={avatarSmallStyle} aria-hidden="true">
          {avatar({ speaking: loading, open, placement: 'header', t })}
        </span>
        <div style={titleBlockStyle}>
          {sheet ? (
            <SheetTitlePrimitive asChild>
              <Text as="h2" level="body" weight="semibold" lines={1}>
                {name}
              </Text>
            </SheetTitlePrimitive>
          ) : (
            <Text as="h2" level="body" weight="semibold" lines={1}>
              {name}
            </Text>
          )}
          <Text as="p" variant="muted" level="caption" lines={1} style={statusStyle}>
            {t('chatbot.status.online')}
          </Text>
        </div>
        <div style={headerActionsStyle}>
          {history ? (
            <Button
              variant="ghost"
              display="full"
              icon={HistoryIcon}
              style={headerButtonStyle}
              aria-label={t('chatbot.history.open')}
              title={t('chatbot.history.open')}
              disabled={loading}
              onClick={() => {
                history.open().catch(reportChatbotError);
              }}
            />
          ) : null}
          <Button
            variant="ghost"
            display="full"
            icon={SquarePen}
            style={headerButtonStyle}
            aria-label={t('chatbot.newConversation')}
            title={t('chatbot.newConversation')}
            disabled={newDisabled}
            onClick={startNew}
          />
          {transcript ? (
            <Button
              variant="ghost"
              display="full"
              icon={Download}
              style={headerButtonStyle}
              aria-label={t('chatbot.transcript.download')}
              title={t('chatbot.transcript.download')}
              disabled={loading || messages.length === 0}
              onClick={saveTranscript}
            />
          ) : null}
          {sheet ? (
            <Button
              variant="ghost"
              intent="cancel"
              display="full"
              style={headerButtonStyle}
              aria-label={t('chatbot.close')}
              title={t('chatbot.close')}
              onClick={sheet.onClose}
            />
          ) : null}
        </div>
      </header>
      <div style={logFrameStyle}>
        <div
          ref={attachLog}
          role="log"
          tabIndex={-1}
          aria-label={name}
          style={logStyle}
          onScroll={onLogScroll}
        >
          <div style={logContentStyle}>
            {historyView !== null
              ? null
              : renderMessages(messages, { editable: true, locked: loading, ratingOf })}
            {historyView?.at === 'list' && historyView.rows !== null ? (
              <>
                <Text as="h3" level="body" weight="semibold" style={historyNoteStyle}>
                  {t('chatbot.history.title')}
                </Text>
                {historyView.rows.length === 0 ? (
                  <Text
                    as="p"
                    variant="muted"
                    level="caption"
                    role="status"
                    style={historyNoteStyle}
                  >
                    {t(
                      historyView.failed ? 'chatbot.history.failed' : 'chatbot.history.empty'
                    )}
                  </Text>
                ) : (
                  <ul style={historyListStyle}>
                    {historyView.rows.map((row) => (
                      <li key={row.contextId}>
                        <Button
                          variant="ghost"
                          display="full"
                          fullWidth
                          wrap
                          style={historyRowStyle}
                          disabled={loading}
                          onClick={() => history?.show(row.contextId)}
                        >
                          <span style={historyRowTextStyle}>
                            <Text as="span" variant="muted" level="caption">
                              {dayLabel(row.lastAt)}
                            </Text>
                            <Text as="span" level="body" lines={2}>
                              {openingLine(row)}
                            </Text>
                          </span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
            {historyView?.at === 'past'
              ? renderMessages(historyView.messages, {
                  editable: false,
                  locked: true,
                  ratingOf: pastRatingOf(historyView.ratings),
                })
              : null}
            {unavailable ? (
              <div style={unavailableStyle}>
                <Text as="p" variant="muted" level="caption" role="status">
                  {t('chatbot.unavailable.text')}
                </Text>
                <Button
                  variant="outline"
                  onClick={() => {
                    retry().catch(reportChatbotError);
                  }}
                >
                  {t('chatbot.unavailable.retry')}
                </Button>
              </div>
            ) : null}
            {!historyLoaded || (historyView === null && loading) ? (
              <div
                style={
                  historyView === null && lastShown?.actor === 'bot'
                    ? typingRowGroupedStyle
                    : typingRowStyle
                }
              >
                <ChatTypingBubble
                  label={t('chatbot.status.typing')}
                  tail={historyView !== null || lastShown?.actor !== 'bot'}
                />
              </div>
            ) : null}
          </div>
        </div>
        {atBottom || historyView?.at === 'list' ? null : (
          <Button
            variant="accent"
            display="full"
            icon={ArrowDown}
            badge={unread > 9 ? '9+' : unread}
            style={scrollDownStyle}
            aria-label={
              unread > 0
                ? `${t('chatbot.scrollDown')} (${t('chatbot.unread', { count: unread })})`
                : t('chatbot.scrollDown')
            }
            title={t('chatbot.scrollDown')}
            onClick={scrollDown}
          />
        )}
      </div>
      <VisuallyHidden>
        <div role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </VisuallyHidden>
      <div style={inputAreaStyle}>
        <ChatTextField
          ref={inputRef}
          name="message"
          label={t('chatbot.typePlaceholder')}
          placeholder={
            historyView !== null ? t('chatbot.history.readOnly') : typingPlaceholder
          }
          maxLength={textMax}
          // never disabled while the bot works: the field keeps its focus (and the phone its
          // keyboard) through send, typing dots and reply; sending waits (`sendTyped`)
          disabled={!canType || historyView !== null}
          focusTarget
          onFilledChange={setFilled}
          // The field closed under the focus: the log region takes it, never the panel (its
          // :focus-visible outline draws a frame around the window).
          onFocusLost={focusLog}
          onKeyDown={(event) => {
            // Desktop: Enter sends, Shift+Enter adds a line. Touch: Enter adds a line,
            // the button sends (WhatsApp).
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              !window.matchMedia(TOUCH_QUERY).matches
            ) {
              event.preventDefault();
              sendTyped();
            }
          }}
          trailing={
            <Button
              variant="accent"
              display="full"
              icon={listening ? Square : micShown ? Mic : SendHorizontal}
              style={roundButtonStyle}
              loading={micShown && dictationBusy}
              // while loading only sending waits: the mic stays as ever (an empty field)
              disabled={
                !canType || historyView !== null || (loading && !micShown && !listening)
              }
              aria-label={roundLabel}
              title={roundLabel}
              aria-pressed={micShown || listening ? listening : undefined}
              // a press keeps the focus in the field (the phone keeps its keyboard)
              onMouseDown={(event) => event.preventDefault()}
              onClick={listening || micShown ? startDictation : sendTyped}
            />
          }
        />
      </div>
      {canType && dictationState.unsupported ? (
        <div style={noticeStyle}>
          <Text variant="muted" level="caption" role="status">
            {t('chatbot.dictation.unavailable')}
          </Text>
        </div>
      ) : null}
      {!canType && limitReached ? (
        <div style={noticeStyle}>
          <Text variant="muted" level="caption" role="status">
            {t('chatbot.typingLimit')}
          </Text>
        </div>
      ) : null}
    </>
  );
}

/**
 * The bot's panel inline on a page, in the page's flow (the admin console's test pane): the
 * panel's surface and scale (`PANEL_CLASS`, `chatScaleStyle`), the docked window's width at most
 * and its height, and the app's own look (the registered host's title, card renderers, step
 * components, dictation and transcript options; the launcher's avatar). No close and no overlay.
 * It reads the bot of the `ChatbotRuntimeProvider` above it (else the page's own).
 *
 * @example
 * ```tsx
 * <ChatbotRuntimeProvider value={runtime}>
 *   <InlineChatPanel />
 * </ChatbotRuntimeProvider>
 * ```
 *
 * @returns The inline panel
 */
export function InlineChatPanel() {
  const [useHost] = useState(getChatbotHostHook);
  const host = useHost();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const { title = CHAT_DEFAULT_TITLE, dictation = true, transcript = false } = host.widget ?? {};
  return (
    <ChatPanel
      open
      frameRef={frameRef}
      frame={(inside) => (
        <div ref={frameRef} className={PANEL_CLASS} style={panelInlineStyle}>
          {inside}
        </div>
      )}
      title={title}
      avatar={getChatbotLauncher().avatar ?? defaultChatAvatar}
      cards={host.cards}
      steps={host.steps}
      dictation={dictation}
      transcript={transcript}
    />
  );
}
