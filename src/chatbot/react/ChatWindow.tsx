'use client';
// packages/features/ai/src/chatbot/react/ChatWindow.tsx

/**
 * @fileoverview Chat window (lazy)
 * @description The chat panel of {@link ChatWidget}, WhatsApp-like (owner, 2026-11-30): a header
 * (avatar, title on one line, a smaller status line "online", then download
 * and close as small icon buttons with tight gaps, hover titles only, no tooltip), the transcript
 * on a plain wallpaper (`--chat-wallpaper`; header and typing bar share one surface,
 * `--chat-bar`, no dividers) anchored to the bottom, with day pills, grouped bubbles, time and
 * ticks, typing dots while the bot works, a "new conversation" button under the last message once the conversation is over (no restart icon) and a round scroll-to-bottom button when scrolled up.
 * It opens on the latest message and keeps it in view while content grows (images loading, the
 * typing field growing) unless the visitor scrolled up. The typing bar is always there
 * (WhatsApp): a pill field and one round brand button (mic when empty and dictation exists, send
 * with text, stop while dictating with the words shown live), an attach icon in the pill when the
 * live form asks for a picture; when typing is not open, the field is disabled with a short
 * placeholder ("Choose an answer above", or "Conversation ended").
 * The end rating is a bot message with reply buttons (the engine's
 * follow-ups); after a poor rating the next typed message is its comment. Loaded on the first open
 * only (`React.lazy`): the page bundle carries the launcher, not this.
 *
 * Layering (owner decisions 2026-11-30-chatbot-mobile-layering): on a phone the panel is a
 * full-screen modal dialog (the page behind is hidden from assistive technology, scroll-locked
 * and unreachable, focus stays inside, Escape closes); from the tablet breakpoint (768px) up it is a docked non-modal
 * dialog that closes when the visitor clicks or tabs back into the page (light dismiss, WCAG 2.2
 * SC 2.4.12). Both are Radix Dialog (the primitive of every framework sheet and dialog), never a
 * native `<dialog>`.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode, UIEvent } from 'react';
import {
  ArrowDown,
  Download,
  Mic,
  Paperclip,
  SendHorizontal,
  Square,
} from 'lucide-react';

import {
  Button,
  SheetContentPrimitive,
  SheetOverlayPrimitive,
  SheetPortalPrimitive,
  SheetPrimitive,
  SheetTitlePrimitive,
  Stack,
  Text,
  VisuallyHidden,
} from '@donotdev/components';
import {
  CHAT_CSAT_COMMENT_MAX_LENGTH,
  CHAT_CSAT_SCORES,
} from '@donotdev/core';
import type { ChatTenant, ChatText } from '@donotdev/core';

import type { ChatEngine, ChatEngineState, ChatMessage } from '../types';
import { ChatPanelProvider } from './ChatChoices';
import { ChatMessageView, ChatTypingBubble } from './ChatMessageView';
import type { ChatFollowUpReplies } from './ChatMessageView';
import { ChatTextField } from './ChatTextField';
import {
  COMPACT_QUERY,
  TOUCH_QUERY,
  buildTranscript,
  chatDayKey,
  getActiveMessageId,
  getLatestLiveMessageId,
  getAnnouncement,
  getMessageLayouts,
  getTicks,
  isFollowUpLive,
  transcriptFileName,
} from './helpers';
import type { ChatAnnouncement } from './helpers';
import { useChatShell } from './shell';
import type { ChatCardRenderer, ChatImageUploader } from './types';
import { useMediaMatch } from './useMediaMatch';
import { useDictation } from './useSpeech';

/** Scrolled this close (px) to the bottom counts as at the bottom. */
const AT_BOTTOM_SLOP = 48;

/** True when the log is scrolled to (or near) its bottom. */
const isAtBottom = (log: HTMLElement) =>
  log.scrollHeight - log.scrollTop - log.clientHeight < AT_BOTTOM_SLOP;

/**
 * Class on the panel, for the app theme: the panel is a framework floating surface
 * (`.dndev-floating`: `--popover`, `--line-2` border, `--radius-floating`, `--shadow-md`), and an
 * app gives its chat window its own look by setting those same tokens on this class in its theme;
 * the transcript's wallpaper, the header and typing bar, the visitor's bubbles and the reply
 * buttons' text are `--chat-wallpaper`, `--chat-bar`, `--chat-bubble-in`, `--chat-bubble-out` and `--chat-reply`.
 */
const PANEL_CLASS = 'dndev-floating dndev-chatbot-panel';

/** Layout only: the look (border, radius, shadow) is the floating surface's. */
const panelBase = {
  position: 'fixed',
  zIndex: 'var(--z-modal)',
  padding: 0,
  // clip, not hidden: a clipped box cannot be scrolled (no layout jump on scrollIntoView).
  overflow: 'clip',
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--popover)',
  // Focus lands on the panel itself when nothing in it should take it: no ring around the window.
  outline: 'none',
} as const;

/**
 * Desktop panel: docked flush to the viewport's end and bottom edges (against the scrollbar),
 * never floating with a gap. Owner decision 2026-11-30: a strip of page left visible under or
 * beside the panel reads as part of the chat (a product name under the typing field looked like
 * a chat item). Only the top-start corner stays rounded; the edges on the viewport side have no
 * corner and no border.
 */
const panelDesktopStyle = {
  ...panelBase,
  insetInlineEnd: 0,
  insetBlockEnd: 0,
  width: 'min(var(--panel-width-lg), calc(100vw - var(--gap-md)))',
  height: 'min(calc(1.75 * var(--panel-width-lg)), calc(100dvh - var(--gap-md)))',
  borderStartEndRadius: 'var(--radius-none)',
  borderEndStartRadius: 'var(--radius-none)',
  borderEndEndRadius: 'var(--radius-none)',
  borderInlineEnd: 'none',
  borderBlockEnd: 'none',
} as const;

/**
 * Phone panel: full screen, modal (no corner, no shadow, no border: nothing around it). With the
 * on-screen keyboard open, the visual viewport is shorter than the layout viewport (iOS keeps
 * fixed elements behind the keyboard): the window writes `--chat-vv-top` / `--chat-vv-height`
 * from `window.visualViewport` so the panel always fills what is visible and the typing field
 * stays above the keyboard. Safe-area insets keep the header and the typing field clear of the
 * notch and the home indicator.
 */
const panelCompactStyle = {
  ...panelBase,
  insetInline: 0,
  insetBlockStart: 'var(--chat-vv-top, 0px)',
  height: 'var(--chat-vv-height, 100dvh)',
  border: 'none',
  borderRadius: 'var(--radius-none)',
  boxShadow: 'var(--shadow-none)',
  paddingBlockEnd: 'env(safe-area-inset-bottom)',
} as const;

/** Phone backdrop: carries the modal scroll lock (Radix), hidden under the full-screen panel. */
const overlayCompactStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 'var(--z-modal)',
  background: 'var(--background)',
} as const;

/** Inline padding shared by the transcript and the typing bar: their start edges line up. */
const EDGE = 'var(--gap-md)';

/**
 * Header: the chat bar surface (same as the typing bar), no divider. Its end padding is `EDGE`
 * minus the icon buttons' own inset, so the close glyph sits as far from the end edge as the
 * avatar from the start edge.
 */
const headerStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--gap-sm)',
  paddingBlock: 'calc(var(--gap-sm) / 2)',
  paddingInlineStart: EDGE,
  paddingInlineEnd: `calc(${EDGE} - (0.75 * var(--touch-target) - var(--icon-md)) / 2)`,
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

const headerCompactStyle = {
  ...headerStyle,
  paddingBlockStart: 'calc(var(--gap-sm) / 2 + env(safe-area-inset-top))',
} as const;

const avatarSmallStyle = { flex: '0 0 auto', display: 'flex' } as const;

const titleBlockStyle = { flex: '1 1 auto', minWidth: 0 } as const;

/** Status line: one step under the title (WhatsApp: name 16px, status 13px). */
const statusStyle = { fontSize: 'var(--font-size-xs)' } as const;

/** Header actions: three small icon buttons, no gap (each still a 36px target: WCAG 2.2 SC 2.5.8). */
const headerActionsStyle = { display: 'flex', flex: '0 0 auto' } as const;

const headerButtonStyle = {
  width: 'calc(0.75 * var(--touch-target))',
  height: 'calc(0.75 * var(--touch-target))',
  minHeight: 0,
  padding: 0,
  flex: '0 0 auto',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
} as const;

/** The transcript and its scroll-to-bottom button. */
const logFrameStyle = {
  position: 'relative',
  flex: '1 1 auto',
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--chat-wallpaper)',
} as const;

const logStyle = {
  flex: '1 1 auto',
  minHeight: 0,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  padding: `var(--gap-sm) ${EDGE}`,
  display: 'flex',
  flexDirection: 'column',
  // Programmatic focus lands here when no field takes it (`focusInto`): no ring.
  outline: 'none',
} as const;

/**
 * The messages, pushed to the bottom of the log (no void above the typing bar), still
 * scrollable. Observed: when it grows (an image loads) the latest message stays in view.
 */
const logContentStyle = {
  marginBlockStart: 'auto',
  display: 'flex',
  flexDirection: 'column',
} as const;

/** Day pill ("Today"), centred above the day's first message. */
const dayPillStyle = {
  alignSelf: 'center',
  marginBlock: 'var(--gap-sm) calc(var(--gap-sm) / 2)',
  padding: 'calc(var(--gap-sm) / 2) var(--gap-sm)',
  borderRadius: 'var(--radius-full)',
  background: 'var(--card)',
  color: 'var(--muted-foreground)',
  fontSize: 'var(--font-size-xs)',
  lineHeight: 1.4,
} as const;

/** The typing dots' row: a group's first bubble after the visitor, else grouped with the bot's. */
const typingRowStyle = {
  display: 'flex',
  marginBlockStart: 'var(--gap-sm)',
} as const;
const typingRowGroupedStyle = {
  ...typingRowStyle,
  marginBlockStart: 'calc(var(--gap-sm) / 4)',
} as const;

/** The "new conversation" button under the last message of an ended conversation. */
const newConversationRowStyle = {
  display: 'flex',
  justifyContent: 'center',
  marginBlockStart: 'var(--gap-md)',
} as const;
const newConversationStyle = {
  color: 'var(--chat-reply)',
  background: 'var(--card)',
  boxShadow: 'var(--shadow-sm)',
  borderRadius: 'var(--radius-full)',
  fontWeight: 'var(--font-weight-medium)',
} as const;

const scrollDownStyle = {
  position: 'absolute',
  insetInlineEnd: EDGE,
  insetBlockEnd: 'var(--gap-sm)',
  width: 'calc(0.85 * var(--touch-target))',
  height: 'calc(0.85 * var(--touch-target))',
  minHeight: 0,
  padding: 0,
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  background: 'var(--card)',
  color: 'var(--muted-foreground)',
  boxShadow: 'var(--shadow-md)',
} as const;

/** Typing bar: the chat bar surface (same as the header), no divider. */
const inputAreaStyle = {
  padding: `var(--gap-sm) ${EDGE}`,
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

/** A notice under the typing bar (dictation unavailable, typing limit), on the same surface. */
const noticeStyle = {
  paddingInline: EDGE,
  paddingBlockEnd: 'var(--gap-sm)',
  flex: '0 0 auto',
  background: 'var(--chat-bar)',
} as const;

/** The one round brand button outside the pill (mic, send, stop), always filled. */
const roundButtonStyle = {
  width: 'var(--touch-target)',
  height: 'var(--touch-target)',
  minHeight: 0,
  padding: 0,
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  flex: '0 0 auto',
} as const;

/** Attach icon inside the pill. */
const attachStyle = {
  width: 'var(--icon-touch)',
  height: 'var(--icon-touch)',
  minHeight: 0,
  padding: 0,
  flex: '0 0 auto',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  color: 'var(--muted-foreground)',
} as const;

/** Writes the visual viewport's top offset and height as CSS variables on `element`. */
function trackVisualViewport(element: HTMLElement): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const update = () => {
    element.style.setProperty('--chat-vv-top', `${viewport.offsetTop}px`);
    element.style.setProperty('--chat-vv-height', `${viewport.height}px`);
  };
  update();
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
  };
}

/** Saves `text` as a UTF-8 `.txt` file (client only, from a click). */
function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: 'text/plain;charset=utf-8' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function freeTextMax(freeText: { maxLength: number } | undefined): number {
  if (!freeText) {
    throw new Error(
      '[ChatBot] typing is open outside a prompt node but the tenant tree has no freeText'
    );
  }
  return freeText.maxLength;
}

/** Radix auto-focus defaults the window replaces with its own focus behaviour. */
const preventDefault = (event: Event) => event.preventDefault();

/**
 * Moves focus into the panel: the live input (or the form's first field) on a pointer device,
 * else the log region (focusable, no ring). Never a reply button (a second Enter would pick it),
 * and never a field on a touch screen (`(pointer: coarse)`: the keyboard would pop over the
 * replies). Keyboard users reach the replies by Tab.
 */
function focusInto(panel: HTMLElement) {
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

/**
 * Panel mounted (Radix): focus goes into it, also when the conversation was already waiting
 * (reopen, a teaser starting on a form), when no new menu or form would trigger it.
 */
const focusOnMount = (event: Event) => {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) focusInto(event.currentTarget);
};

/** Sets a field's value; `input` is dispatched so its height, counter and filled flag follow. */
function setFieldValue(field: HTMLTextAreaElement, value: string) {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Days between two local calendar days (`chatDayKey`). */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00`) - Date.parse(`${from}T00:00:00`)) / 86_400_000
  );
}

/** Props of {@link ChatWindow}: the widget's engine and display props. */
export interface ChatWindowProps {
  engine: ChatEngine;
  state: ChatEngineState;
  /** Translates a tenant text with the live params. */
  tt: (text: ChatText) => string;
  tenant: ChatTenant;
  open: boolean;
  panelId: string;
  onOpenChange: (open: boolean) => void;
  /** Runs an engine call; errors are logged and reported. */
  run: (call: () => Promise<void>) => Promise<boolean>;
  /** Reports a widget failure (speech, upload). */
  report: (error: Error) => void;
  title: ChatText;
  avatar: (state: {
    speaking: boolean;
    open: boolean;
    placement: 'launcher' | 'header';
  }) => ReactNode;
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  uploadImage?: ChatImageUploader;
  dictation: boolean;
  transcript: boolean;
  csat: boolean;
  /**
   * A new visitor's tree is loading: the typing dots show, replies and the typing bar are
   * disabled until the widget is replaced by the new release's.
   */
  busy: boolean;
}

/**
 * The chat panel. Focus goes into it on every open and, when it was lost, whenever a new menu,
 * form or input becomes live (see `focusInto`: never a reply button, never a field on a touch
 * screen); Escape closes it.
 *
 * @param props - Engine, state and display props from the widget
 */
export function ChatWindow({
  engine,
  state,
  tt,
  tenant,
  open,
  panelId,
  onOpenChange,
  run,
  report,
  title,
  avatar,
  cards,
  uploadImage,
  dictation,
  transcript,
  csat,
  busy,
}: ChatWindowProps) {
  const { t, language } = useChatShell().useTranslation('ai');
  const [announcement, setAnnouncement] = useState('');
  const [filled, setFilled] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const compact = useMediaMatch(COMPACT_QUERY);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const announced = useRef<string | null>(null);
  /** Pinned to the bottom: the log follows new and growing content until the visitor scrolls up. */
  const atBottomRef = useRef(true);
  /** The log's scroll position at its last scroll event: tells a scroll up from one down. */
  const lastScrollTop = useRef(0);
  /** The field's text when dictation started: the live words are appended to it. */
  const dictationBase = useRef('');

  const setPanelRef = (element: HTMLDivElement | null) => {
    panelRef.current = element;
    setPanel(element);
  };

  /**
   * The log's ref (stable: React re-attaches a new callback on every render). The log mounts with
   * the panel (every open: Radix mounts the panel's content on open): it starts at the latest
   * message, pinned. Then a `ResizeObserver` on the log (the typing field grows, the keyboard
   * opens) and on its content (an image loads, result cards, a late lookup) keeps the latest
   * message in view while pinned; scrolled up, it re-measures, so the scroll-to-bottom button
   * shows.
   */
  const [attachLog] = useState(() => (log: HTMLDivElement | null) => {
    logRef.current = log;
    if (!log) return;
    log.scrollTop = log.scrollHeight;
    lastScrollTop.current = log.scrollTop;
    atBottomRef.current = true;
    setAtBottom(true);
    const observer = new ResizeObserver(() => {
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

  const currentNode =
    state.currentNodeId === null
      ? undefined
      : tenant.tree.nodes[state.currentNodeId];
  // An open form is the visitor's input: a typing field beside it would compete with it, except
  // a form asking for a picture (the attach icon in the pill opens its picker, WhatsApp-like).
  const liveForm = currentNode?.kind === 'ask' ? currentNode : undefined;
  const formHasImage =
    liveForm?.fields.some((field) => field.kind === 'image') ?? false;
  // After a poor rating, the next typed message is its comment (even once the tree stops typing).
  const commentStep = csat && state.csatStage === 'comment';
  const typingNow =
    commentStep || (state.canType && (!liveForm || formHasImage));
  // A prompt node's answer is typed: its own limit and example answer.
  const prompt = currentNode?.kind === 'prompt' ? currentNode : undefined;
  // The typed limit of the input the engine takes now: the comment's, the prompt's, else free
  // text's (typing open outside both requires the tree's `freeText`).
  const typingMaxNow = !typingNow
    ? 0
    : commentStep
      ? CHAT_CSAT_COMMENT_MAX_LENGTH
      : prompt
        ? prompt.maxLength
        : freeTextMax(tenant.tree.freeText);
  // The typing bar is always there; typing is open when the engine takes text. While the bot
  // works, the bar keeps its last open/closed state, its limit included (no flicker on every turn;
  // sending waits for the bot): the step that opened it may be over (a sent rating comment), so
  // the limit is never recomputed from a state that takes no text. The sent text itself leaves
  // the field at once (`sendTyped`).
  const [typing, setTyping] = useState({ open: typingNow, max: typingMaxNow });
  if (
    state.status !== 'running' &&
    (typing.open !== typingNow || typing.max !== typingMaxNow)
  ) {
    setTyping({ open: typingNow, max: typingMaxNow });
  }
  const typingOpen = typing.open;

  const dictationState = useDictation(
    dictation && typingOpen,
    language,
    (text) => {
      const field = inputRef.current;
      if (!field) return;
      const base = dictationBase.current;
      field.value = base === '' ? text : `${base} ${text}`;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus({ preventScroll: true });
    },
    report
  );

  const activeId = getActiveMessageId(state);
  // Only the newest waiting question is tappable; older menus and follow-ups render disabled.
  const latestLiveId = getLatestLiveMessageId(state);
  // Something above waits for the visitor (a live menu or form, a rating follow-up).
  const waitingAbove =
    activeId !== null || state.messages.some((message) => isFollowUpLive(message, state));
  const lastMessage = state.messages[state.messages.length - 1];
  // The conversation is over (an end reached, the rating answered): the only way to start again.
  const conversationOver =
    state.atEnd && !state.messages.some((message) => isFollowUpLive(message, state));
  const layouts = getMessageLayouts(state.messages);
  // The last message the transcript shows (an action alone shows nothing): the typing dots group with it.
  const lastShown = state.messages.filter((_, index) => layouts[index] !== null).at(-1);

  // Focus stays where the visitor is (the typing field, a reply they tabbed to). It moves into the
  // panel only when it was lost: a picked reply unmounted, the input opened or closed (the first
  // focus on open is Radix's `onOpenAutoFocus` below: it mounts the panel a render after `open`).
  useEffect(() => {
    if (!open) return;
    const element = panelRef.current;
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
    focusInto(element);
  }, [open, activeId, typingOpen]);

  // Typing closed (a form, the end): the field empties, its next opening starts blank.
  useEffect(() => {
    if (typingOpen) return;
    const field = inputRef.current;
    if (field && field.value !== '') {
      field.value = '';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setFilled(false);
  }, [typingOpen]);

  // Phone: keep the panel above the on-screen keyboard.
  useEffect(() => {
    const element = panelRef.current;
    if (!open || !compact || !element) return;
    return trackVisualViewport(element);
  }, [open, compact]);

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
  }, [lastMessage?.id, lastMessage?.outputs, state.status]);

  // One polite live region: announce a bot message once its node has finished.
  const next: ChatAnnouncement | null = getAnnouncement(
    state.messages,
    state.status
  );
  useEffect(() => {
    if (!next || next.id === announced.current) return;
    announced.current = next.id;
    setAnnouncement(
      t('chatbot.newMessage', {
        title: tt(title),
        text: next.texts.map(tt).join(' '),
      })
    );
  });

  // Only the visitor scrolling up unpins the log; reaching the bottom pins it again. The event of
  // the log's own scroll to the bottom can arrive after more content was added (a follow-up
  // message, an image): not at the bottom then, but not scrolled up, so it stays pinned and the
  // observer follows the new content (it unpinned there, leaving the last menu under the bar).
  const onLogScroll = (event: UIEvent<HTMLDivElement>) => {
    const log = event.currentTarget;
    const up = log.scrollTop < lastScrollTop.current;
    lastScrollTop.current = log.scrollTop;
    const pinned = isAtBottom(log) || (atBottomRef.current && !up);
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
    if (!field || !typingOpen || busy || state.status === 'running') return;
    const text = field.value.trim();
    if (text === '') {
      field.focus({ preventScroll: true });
      return;
    }
    const score = state.csat;
    const call =
      commentStep && score !== null
        ? async () => engine.rateConversation(score, text)
        : () => engine.type(text);
    // The field empties at once (WhatsApp: the bubble is the feedback, no duplicate text); a failed
    // send puts the text back, unless the visitor already typed something else.
    const typed = field.value;
    setFieldValue(field, '');
    void run(call).then((ok) => {
      if (!ok && field.value === '') setFieldValue(field, typed);
    });
  };

  const startDictation = () => {
    if (dictationState.status === 'idle') {
      dictationBase.current = inputRef.current?.value.trimEnd() ?? '';
    }
    dictationState.toggle();
  };

  const attachPicture = () => {
    panelRef.current
      ?.querySelector<HTMLInputElement>('input[data-chat-image]:not(:disabled)')
      ?.click();
  };

  const saveTranscript = () => {
    const text = buildTranscript(state.messages, state.answers, {
      tt,
      botName: tt(title),
      youName: t('chatbot.you'),
      results: (count) => t('chatbot.transcript.results', { count }),
      time: (iso) =>
        new Date(iso).toLocaleString(language, {
          dateStyle: 'short',
          timeStyle: 'short',
        }),
    });
    downloadText(
      transcriptFileName(tt(title), new Date().toISOString(), language),
      text
    );
  };

  /** The live replies of a rating follow-up (none once answered). */
  const followUpOf = (message: ChatMessage): ChatFollowUpReplies | undefined => {
    const followUp = message.followUp;
    if (!followUp || !isFollowUpLive(message, state)) return undefined;
    switch (followUp.kind) {
      case 'csat':
        return {
          replies: CHAT_CSAT_SCORES.map((score) => ({
            id: String(score),
            label: tt({ key: `ai:chatbot.csat.scores.${score}` }),
          })),
          onPick: (id) => {
            const score = CHAT_CSAT_SCORES.find((s) => String(s) === id);
            if (score === undefined) return;
            void run(async () => engine.rateConversation(score));
          },
        };
      case 'csatComment':
        return {
          replies: [{ id: 'skip', label: t('chatbot.csat.skip') }],
          onPick: () => void run(async () => engine.skipCsatComment()),
        };
      case 'thanks':
        return undefined;
    }
  };

  const today = chatDayKey(new Date().toISOString());
  const dayLabel = (iso: string) => {
    const gap = daysBetween(chatDayKey(iso), today);
    if (gap === 0) return t('chatbot.today');
    if (gap === 1) return t('chatbot.yesterday');
    return new Date(iso).toLocaleDateString(language, { dateStyle: 'medium' });
  };

  const speaking = state.status === 'running';
  // While the bot works with nothing on screen yet (a lookup shows its own dots in its bubble).
  const typingShown =
    (speaking || busy) &&
    !(
      lastMessage?.actor === 'bot' &&
      lastMessage.outputs.some((output) => output.type === 'pending')
    );
  const listening = dictationState.status === 'listening';
  const dictationBusy =
    dictationState.status === 'installing' ||
    dictationState.status === 'checking';
  const micShown = dictationState.available && !filled;
  const typingPlaceholder = !typingOpen
    ? state.status === 'ended' && !waitingAbove
      ? t('chatbot.typeEnded')
      : t('chatbot.typeClosed')
    : commentStep
      ? t('chatbot.csat.comment')
      : prompt?.placeholder
        ? tt(prompt.placeholder)
        : t('chatbot.typePlaceholder');
  const roundLabel = listening
    ? t('chatbot.dictation.stop')
    : micShown
      ? t('chatbot.dictation.start')
      : t('chatbot.send');

  return (
    <SheetPrimitive open={open} onOpenChange={onOpenChange} modal={compact}>
      <SheetPortalPrimitive>
        {compact ? <SheetOverlayPrimitive style={overlayCompactStyle} /> : null}
        <SheetContentPrimitive
          ref={setPanelRef}
          id={panelId}
          className={PANEL_CLASS}
          aria-modal={compact ? true : undefined}
          aria-describedby={undefined}
          style={compact ? panelCompactStyle : panelDesktopStyle}
          onOpenAutoFocus={focusOnMount}
          onCloseAutoFocus={preventDefault}
        >
          <ChatPanelProvider value={panel}>
            <header style={compact ? headerCompactStyle : headerStyle}>
              <span style={avatarSmallStyle} aria-hidden="true">
                {avatar({ speaking, open, placement: 'header' })}
              </span>
              <div style={titleBlockStyle}>
                <SheetTitlePrimitive asChild>
                  <Text as="h2" level="body" weight="semibold" lines={1}>
                    {tt(title)}
                  </Text>
                </SheetTitlePrimitive>
                <Text as="p" variant="muted" level="caption" lines={1} style={statusStyle}>
                  {t('chatbot.status.online')}
                </Text>
              </div>
              <div style={headerActionsStyle}>
                {transcript ? (
                  <Button
                    variant="ghost"
                    display="full"
                    icon={Download}
                    style={headerButtonStyle}
                    aria-label={t('chatbot.transcript.download')}
                    title={t('chatbot.transcript.download')}
                    disabled={state.messages.length === 0}
                    onClick={saveTranscript}
                  />
                ) : null}
                <Button
                  variant="ghost"
                  intent="cancel"
                  display="full"
                  style={headerButtonStyle}
                  aria-label={t('chatbot.close')}
                  title={t('chatbot.close')}
                  onClick={() => onOpenChange(false)}
                />
              </div>
            </header>
            <div style={logFrameStyle}>
              <div
                ref={attachLog}
                role="log"
                tabIndex={-1}
                aria-label={tt(title)}
                style={logStyle}
                onScroll={onLogScroll}
              >
                <div style={logContentStyle}>
                  {state.messages.map((message, index) => {
                    const layout = layouts[index];
                    if (!layout) return null;
                    const isUser = message.actor === 'user';
                    return [
                      layout.newDay ? (
                        <span key={`day-${message.id}`} style={dayPillStyle}>
                          {dayLabel(message.at)}
                        </span>
                      ) : null,
                      <ChatMessageView
                        key={message.id}
                        message={message}
                        layout={layout}
                        ticks={isUser ? getTicks(state.messages, index) : undefined}
                        active={message.id === activeId}
                        engine={engine}
                        cards={cards}
                        tt={tt}
                        speaker={isUser ? t('chatbot.you') : tt(title)}
                        conversationId={state.conversationId}
                        uploadImage={uploadImage}
                        language={language}
                        followUp={followUpOf(message)}
                        superseded={
                          busy ||
                          (message.id !== latestLiveId &&
                            (message.id === activeId || isFollowUpLive(message, state)))
                        }
                        run={(call) => {
                          void run(call);
                        }}
                      />,
                    ];
                  })}
                  {typingShown ? (
                    <div
                      style={
                        lastShown?.actor === 'bot' ? typingRowGroupedStyle : typingRowStyle
                      }
                    >
                      <ChatTypingBubble
                        label={t('chatbot.status.typing')}
                        tail={lastShown?.actor !== 'bot'}
                      />
                    </div>
                  ) : null}
                  {conversationOver ? (
                    <div style={newConversationRowStyle}>
                      <Button
                        variant="ghost"
                        style={newConversationStyle}
                        onClick={() => {
                          void run(() => engine.restart());
                        }}
                      >
                        {t('chatbot.newConversation')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
              {atBottom ? null : (
                <Button
                  variant="ghost"
                  display="full"
                  icon={ArrowDown}
                  style={scrollDownStyle}
                  aria-label={t('chatbot.scrollDown')}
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
                pill
                label={
                  commentStep
                    ? t('chatbot.csat.comment')
                    : t('chatbot.typePlaceholder')
                }
                placeholder={typingPlaceholder}
                maxLength={typing.max}
                disabled={!typingOpen || busy}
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
                leading={
                  typingOpen && formHasImage && !commentStep ? (
                    <Button
                      variant="ghost"
                      display="full"
                      icon={Paperclip}
                      style={attachStyle}
                      aria-label={t('chatbot.attach')}
                      title={t('chatbot.attach')}
                      onClick={attachPicture}
                    />
                  ) : undefined
                }
                trailing={
                  <Button
                    variant="primary"
                    display="full"
                    icon={listening ? Square : micShown ? Mic : SendHorizontal}
                    style={roundButtonStyle}
                    loading={micShown && dictationBusy}
                    disabled={!typingOpen || busy}
                    aria-label={roundLabel}
                    title={roundLabel}
                    aria-pressed={micShown || listening ? listening : undefined}
                    onClick={listening || micShown ? startDictation : sendTyped}
                  />
                }
              />
            </div>
            {typingOpen && dictationState.unsupported ? (
              <div style={noticeStyle}>
                <Text variant="muted" level="caption" role="status">
                  {t('chatbot.dictation.unavailable')}
                </Text>
              </div>
            ) : null}
            {!typingOpen && state.typingLimitReached ? (
              <div style={noticeStyle}>
                <Text variant="muted" level="caption" role="status">
                  {t('chatbot.typingLimit')}
                </Text>
              </div>
            ) : null}
          </ChatPanelProvider>
        </SheetContentPrimitive>
      </SheetPortalPrimitive>
    </SheetPrimitive>
  );
}

export default ChatWindow;
