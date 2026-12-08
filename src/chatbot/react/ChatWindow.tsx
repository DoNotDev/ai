'use client';
// packages/features/ai/src/chatbot/react/ChatWindow.tsx

/**
 * @fileoverview Chat window (lazy)
 * @description The chat panel of {@link ChatWidget}, WhatsApp-like (owner, 2026-11-30): a header
 * (avatar, title on one line, a smaller status line "online", then History (signed-in visitors of
 * a published bot), « New conversation », download (opt-in) and close as small icon buttons with
 * tight gaps, hover titles only, no tooltip), the transcript
 * on a plain wallpaper (`--chat-wallpaper`; header and typing bar share one surface,
 * `--chat-bar`, no dividers) anchored to the bottom, with grouped bubbles, time and
 * ticks (no day pills), typing dots while the bot works and before each bot message (typed at a human pace,
 * 1-3 s by its length: `usePacedState`, owner decision 2026-12-02) and a round scroll-to-bottom
 * button when scrolled up.
 * It opens on the latest message and keeps it in view while content grows (images loading, the
 * typing field growing) unless the visitor scrolled up. The typing bar is always there
 * (WhatsApp): a pill field and one round brand button in `--accent` (mic when empty and dictation exists, send
 * with text, stop while dictating with the words shown live); when typing is not open, the field
 * is disabled with a short
 * placeholder ("Choose an answer above", or "Conversation ended").
 * Until the visitor acts (no pick, no typed message: `isWelcomeState`), the log shows the welcome
 * layout instead (`ChatWelcome`, W7): avatar large, name, welcome text, the root menu as chips.
 * Every menu keeps its replies once answered (D5, owner 2026-12-04): an answered menu folds to
 * its latest pick with « Change answer » (W4; a reply of an earlier menu runs its branch at the
 * bottom), a reply that cannot be picked now disabled; a pick draws no visitor bubble; each menu
 * is one tab stop, arrows move inside it (W6). Every bot message has a small 👎 / 👍 pair (D4,
 * D8: changeable, the active thumb tapped again clears it; no question, no thanks). History (owner
 * 2026-12-07) lists the past conversations in the log and opens one read-only (ratings still
 * live, `rateStored`), a back arrow at the header's start returns to the current one.
 * Loaded on the first open only (`React.lazy`): the page bundle carries the launcher, not this.
 *
 * Layering (owner decisions 2026-11-30-chatbot-mobile-layering): on a phone the panel is a
 * full-screen modal dialog (the page behind is hidden from assistive technology, scroll-locked
 * and unreachable, focus stays inside, Escape closes); from the tablet breakpoint (768px) up it is
 * a docked non-modal dialog that stays open beside the page (W5b, owner 2026-12-05: clicks and
 * focus on the page keep it, `dismissOnOutside={false}`), closed by its close button or Escape,
 * Escape also with focus on the page (WCAG 2.2 SC 2.4.11). Both are Radix Dialog (the primitive
 * of every framework sheet and dialog), never a native `<dialog>`.
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode, UIEvent } from 'react';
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
  SheetContentPrimitive,
  SheetOverlayPrimitive,
  SheetPortalPrimitive,
  SheetPrimitive,
  SheetTitlePrimitive,
  Stack,
  Text,
  VisuallyHidden,
  isRTLLanguage,
} from '@donotdev/components';
import { CHAT_HISTORY_CONVERSATIONS_MAX, CHAT_ROUTE } from '@donotdev/core';
import type { ChatConversationSummary, ChatRating, ChatText } from '@donotdev/core';

import { isChatAnswer } from '../engine';
import type { ChatEngineState, ChatMessage } from '../types';
import { setChatbot, useChatbot } from '../useChatbot';
import { reportChatbotError, runChatbotCall } from './botRuntime';
import { ChatPanelProvider } from './ChatChoices';
import { focusLauncher } from './ChatLauncher';
import { ChatMessageView, ChatTypingBubble } from './ChatMessageView';
import { ChatTextField } from './ChatTextField';
import { ChatWelcome } from './ChatWelcome';
import {
  COMPACT_QUERY,
  TOUCH_QUERY,
  buildTranscript,
  chatDayKey,
  getAnnouncement,
  getChoicePicks,
  getMessageLayouts,
  getTicks,
  isWelcomeState,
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
  logFrameStyle,
  panelCompactStyle,
  panelDesktopStyle,
} from './panelFrame';
import { useChatShell } from './shell';
import type { ChatAvatar, ChatCardRenderer } from './types';
import { useMediaMatch } from './useMediaMatch';
import { usePacedState } from './usePacedState';
import { useDictation } from './useSpeech';

/** Scrolled this close (px) to the bottom counts as at the bottom. */
const AT_BOTTOM_SLOP = 48;

/** True when the log is scrolled to (or near) its bottom. */
const isAtBottom = (log: HTMLElement) =>
  log.scrollHeight - log.scrollTop - log.clientHeight < AT_BOTTOM_SLOP;

/** Phone backdrop: carries the modal scroll lock (Radix), hidden under the full-screen panel. */
const overlayCompactStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 'var(--z-modal)',
  background: 'var(--background)',
} as const;

const titleBlockStyle = { flex: '1 1 auto', minWidth: 0 } as const;

/** Status line: one step under the title (WhatsApp: name 16px, status 13px). */
const statusStyle = { fontSize: 'var(--font-size-xs)' } as const;

/** Header actions: three small icon buttons, no gap (each still a 36px target: WCAG 2.2 SC 2.5.8). */
const headerActionsStyle = { display: 'flex', flex: '0 0 auto' } as const;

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

/** The welcome layout (W7): centred in the log's height, not pushed to its bottom. */
const logContentWelcomeStyle = {
  ...logContentStyle,
  marginBlock: 'auto',
} as const;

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

/** The typing dots' row: a group's first bubble after the visitor, else grouped with the bot's. */
const typingRowStyle = {
  display: 'flex',
  marginBlockStart: 'var(--gap-sm)',
} as const;
const typingRowGroupedStyle = {
  ...typingRowStyle,
  marginBlockStart: 'calc(var(--gap-sm) / 4)',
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

/** The one round brand button outside the pill (mic, send, stop), always filled in `--accent`. */
const roundButtonStyle = {
  width: 'var(--touch-target)',
  height: 'var(--touch-target)',
  minHeight: 0,
  padding: 0,
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
  flex: '0 0 auto',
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
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Radix auto-focus defaults the window replaces with its own focus behaviour. */
const preventDefault = (event: Event) => event.preventDefault();

/**
 * On close, focus goes back to the launcher when it went down with the panel (nothing focused, or
 * still inside the closing panel): never lost on the page (WCAG 2.4.3). A sheet or page the chat
 * opened keeps its focus. Runs when the panel unmounts, after its exit animation: checking on the
 * `open` change instead found focus still inside the panel and never moved it.
 */
const returnFocusOnClose = (event: Event) => {
  event.preventDefault();
  const active = document.activeElement;
  if (!active || active === document.body || active.closest(`.${PANEL_CLASS}`)) {
    focusLauncher();
  }
};

/**
 * Moves focus into the panel: the live input on a pointer device,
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
 * (reopen, a teaser starting on a prompt), when no new menu or input would trigger it.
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

/**
 * What History shows in the log: the list of past conversations (`rows` null while it loads), or
 * one of them read-only (`messages` null while it loads; `ratings` the visitor's ratings of its
 * answers, stored ones first). `failed`: the read failed.
 */
type HistoryView =
  | {
      at: 'list';
      rows: readonly ChatConversationSummary[] | null;
      failed: boolean;
    }
  | {
      at: 'past';
      messages: readonly ChatMessage[] | null;
      ratings: Readonly<Record<string, ChatRating>>;
      failed: boolean;
    };

/** Days between two local calendar days (`chatDayKey`). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00`) - Date.parse(`${from}T00:00:00`)) / 86_400_000);
}

/** Props of {@link ChatWindow}: how the panel looks and its open state (the bot is read through `useChatbot`). */
export interface ChatWindowProps {
  open: boolean;
  panelId: string;
  onOpenChange: (open: boolean) => void;
  title: ChatText;
  avatar: ChatAvatar;
  cards?: Readonly<Record<string, ChatCardRenderer>>;
  dictation: boolean;
  transcript: boolean;
}

/**
 * The chat panel, rendered from the bot's API (`useChatbot`, headless). Focus goes into it on
 * every open and, when it was lost, whenever a new menu or input becomes live (see `focusInto`:
 * never a reply button, never a field on a touch screen); Escape closes it. While the
 * conversation is being opened (`opening`) the log shows only the typing dots; busy (`busy`):
 * the typing dots show, replies and the typing bar are disabled.
 *
 * @param props - Display props and the open state from the widget
 */
export function ChatWindow({
  open,
  panelId,
  onOpenChange,
  title,
  avatar,
  cards,
  dictation,
  transcript,
}: ChatWindowProps) {
  const tt = useChatbot('translate');
  const status = useChatbot('conversation');
  const messages = useChatbot('messages');
  const conversationId = useChatbot('conversationId');
  const opening = useChatbot('opening');
  const busy = useChatbot('busy');
  const history = useChatbot('history');
  const currentNode = useChatbot('currentNode');
  const activeMessageId = useChatbot('activeMessageId');
  const send = useChatbot('send');
  const rate = useChatbot('rate');
  const rateStored = useChatbot('rateStored');
  const restart = useChatbot('restart');
  // The transcript as the visitor sees it: each new bot message after its typing dots.
  const paced = usePacedState(messages, status, conversationId, tt);
  const canType = useChatbot('canType');
  const typingLimitReached = useChatbot('typingLimitReached');
  const ratings = useChatbot('ratings');
  const disabledChoices = useChatbot('disabledChoices');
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
  // Tells the launcher its placeholder panel can leave: this window is on screen.
  useEffect(() => {
    if (!open) return;
    setChatbot({ panelMounted: true });
    return () => setChatbot({ panelMounted: false });
  }, [open]);
  /** Pinned to the bottom: the log follows new and growing content until the visitor scrolls up. */
  const atBottomRef = useRef(true);
  /**
   * The welcome layout is shown (set on every render): the log reads from the top then, it never
   * follows the bottom (that rule is the transcript's).
   */
  const welcomeRef = useRef(false);
  /** The log's scroll position at its last scroll event: tells a scroll up from one down. */
  const lastScrollTop = useRef(0);
  /** The field's text when dictation started: the live words are appended to it. */
  const dictationBase = useRef('');
  /** History in the log (list or a past conversation), null: the current conversation. */
  const [historyView, setHistoryView] = useState<HistoryView | null>(null);
  /** Counts History's reads: a read answered after the visitor moved on is dropped. */
  const historyRead = useRef(0);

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
   * shows. The welcome layout opens at the top and is never moved (a short panel shows the
   * avatar, the visitor scrolls to the rest).
   */
  const [attachLog] = useState(() => (log: HTMLDivElement | null) => {
    logRef.current = log;
    if (!log) return;
    log.scrollTop = welcomeRef.current ? 0 : log.scrollHeight;
    lastScrollTop.current = log.scrollTop;
    atBottomRef.current = true;
    setAtBottom(true);
    const observer = new ResizeObserver(() => {
      if (welcomeRef.current) return;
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

  const typingNow = canType;
  // A prompt or propose step takes typed text: its example answer.
  const prompt =
    currentNode?.kind === 'prompt' || currentNode?.kind === 'propose' ? currentNode : undefined;
  // The typing bar is always there; typing is open when the engine takes text, at most
  // `CHAT_ROUTE.TEXT_MAX` characters (the framework's limit, everywhere). While the bot works,
  // the bar keeps its last open/closed state (no flicker on every turn; sending waits for the
  // bot). The sent text itself leaves the field at once (`sendTyped`).
  const [typingOpen, setTypingOpen] = useState(typingNow);
  if (paced.status !== 'running' && typingOpen !== typingNow) {
    setTypingOpen(typingNow);
  }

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
    reportChatbotError
  );

  // A message still behind its typing dots is not live yet.
  const activeId = paced.status === 'waiting' ? activeMessageId : null;
  const lastMessage = paced.messages[paced.messages.length - 1];
  // The reply each answered row of replies folds to (D5, W4: the latest pick, per row).
  const picks = getChoicePicks(paced.messages);
  // The visitor has not acted yet: the welcome layout replaces the transcript (W7). While an earlier
  // conversation may still arrive (`history`), neither layout: the log shows the typing dots only, then
  // whichever layout applies once history settled (no jump either way).
  const welcome = !opening && historyView === null && isWelcomeState(paced.messages);
  // The History list reads from its top too: the log never follows its bottom.
  welcomeRef.current = welcome || historyView?.at === 'list';
  // Replies wait while the bot answers (or a new tree loads): a tap would be refused.
  const repliesLocked = busy || paced.status === 'running';
  const layouts = getMessageLayouts(paced.messages);
  // The last message the transcript shows (an action alone shows nothing): the typing dots group with it.
  const lastShown = paced.messages.filter((_, index) => layouts[index] !== null).at(-1);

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

  // Typing closed (buttons only, a blocked visitor): the field empties, its next opening starts blank.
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
  // later (images) is followed by the log's observer (`attachLog`). The welcome layout reads from
  // its top (W7); leaving it (the first pick or typed message) goes to the bottom.
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    if (welcome) {
      log.scrollTop = 0;
      return;
    }
    if (atBottomRef.current || lastMessage?.actor === 'user') {
      log.scrollTop = log.scrollHeight;
      atBottomRef.current = true;
    }
  }, [lastMessage?.id, lastMessage?.outputs, paced.status, welcome]);

  // History: the list opens at its top, a past conversation at its latest message; back on the
  // current conversation, at its latest message.
  const historyAt = historyView?.at ?? null;
  const historyLoaded =
    historyView === null ||
    (historyView.at === 'list' ? historyView.rows !== null : historyView.messages !== null);
  useEffect(() => {
    const log = logRef.current;
    if (!log || (welcomeRef.current && historyAt === null)) return;
    log.scrollTop = historyAt === 'list' ? 0 : log.scrollHeight;
    atBottomRef.current = historyAt !== 'list';
    setAtBottom(true);
  }, [historyAt, historyLoaded]);

  // One polite live region: announce a bot message once its node has finished.
  const next: ChatAnnouncement | null = getAnnouncement(paced.messages, paced.status);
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
    if (!field || !typingOpen || busy || paced.status === 'running') return;
    const text = field.value.trim();
    if (text === '') {
      field.focus({ preventScroll: true });
      return;
    }
    const call = () => send(text);
    // The field empties at once (WhatsApp: the bubble is the feedback, no duplicate text); a failed
    // send puts the text back, unless the visitor already typed something else.
    const typed = field.value;
    setFieldValue(field, '');
    void runChatbotCall(call).then((ok) => {
      if (!ok && field.value === '') setFieldValue(field, typed);
    });
  };

  const startDictation = () => {
    if (dictationState.status === 'idle') {
      dictationBase.current = inputRef.current?.value.trimEnd() ?? '';
    }
    dictationState.toggle();
  };

  // « New conversation »: nothing to restart until the visitor acted (a pick, a typed message);
  // never while the conversation is being opened or a new tree loads. Ratings alone do not count.
  const nothingNew = !messages.some((message) => message.actor === 'user');
  const newDisabled = busy || opening || nothingNew;
  const startNew = (): void => {
    closeHistory();
    void runChatbotCall(restart).then((ok) => {
      // The button is disabled now (nothing to restart): focus goes back into the panel.
      const element = panelRef.current;
      if (ok && element) focusInto(element);
    });
  };

  const saveTranscript = () => {
    closeHistory();
    const text = buildTranscript(paced.messages, {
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
    downloadText(transcriptFileName(tt(title), new Date().toISOString(), language), text);
  };

  /** Back to the current conversation (a pending History read is dropped). */
  function closeHistory(): void {
    historyRead.current += 1;
    setHistoryView(null);
  }

  /** History's list: read each time it opens, the current conversation left out. */
  const openHistory = (): void => {
    if (!history) return;
    const read = ++historyRead.current;
    setHistoryView({ at: 'list', rows: null, failed: false });
    const current = conversationId;
    history.list().then(
      (rows) => {
        if (read !== historyRead.current) return;
        const past = rows
          .filter((row) => row.conversationId !== current && row.opening !== null)
          .slice(0, CHAT_HISTORY_CONVERSATIONS_MAX);
        setHistoryView({ at: 'list', rows: past, failed: false });
      },
      (error: unknown) => {
        console.error('[ChatBot] past conversations not read', error);
        if (read === historyRead.current) setHistoryView({ at: 'list', rows: [], failed: true });
      }
    );
  };

  /** A past conversation, read-only: its turns are read now. */
  const openPast = (conversationId: string): void => {
    if (!history) return;
    const read = ++historyRead.current;
    setHistoryView({ at: 'past', messages: null, ratings: {}, failed: false });
    history.read(conversationId).then(
      (messages) => {
        if (read !== historyRead.current) return;
        const ratings: Record<string, ChatRating> = {};
        for (const message of messages) {
          if (message.rating !== undefined) ratings[message.id] = message.rating;
        }
        setHistoryView({ at: 'past', messages, ratings, failed: false });
      },
      (error: unknown) => {
        console.error('[ChatBot] past conversation not read', error);
        if (read === historyRead.current) {
          setHistoryView({
            at: 'past',
            messages: [],
            ratings: {},
            failed: true,
          });
        }
      }
    );
  };

  /** Rates an answer of the past conversation shown: a rating turn of the current one. */
  const ratePast = (message: ChatMessage, value: ChatRating | null): void => {
    void runChatbotCall(async () => {
      rateStored(value, message);
      setHistoryView((view) => {
        if (view?.at !== 'past') return view;
        const ratings = { ...view.ratings };
        if (value === null) delete ratings[message.id];
        else ratings[message.id] = value;
        return { ...view, ratings };
      });
    });
  };

  const rtl = isRTLLanguage(language);
  const today = chatDayKey(new Date().toISOString());
  const dayLabel = (iso: string) => {
    const gap = daysBetween(chatDayKey(iso), today);
    if (gap === 0) return t('chatbot.today');
    if (gap === 1) return t('chatbot.yesterday');
    return new Date(iso).toLocaleDateString(language, { dateStyle: 'medium' });
  };

  const speaking = paced.status === 'running';
  /** A bot message's 👎 / 👍 pair: every answer can be rated (D8), welcome included. */
  const ratingOf = (message: ChatMessage) =>
    isChatAnswer(message)
      ? {
          value: ratings[message.id] ?? null,
          onRate: (value: ChatRating | null) => {
            void runChatbotCall(async () => rate(value, message.id));
          },
          disabled: busy,
        }
      : undefined;
  /** Messages as transcript bubbles: the current conversation's, or a past one's (read-only). */
  const renderMessages = (
    messages: readonly ChatMessage[],
    view: {
      picks: ReturnType<typeof getChoicePicks>;
      layouts: ReturnType<typeof getMessageLayouts>;
      unavailable: ChatEngineState['disabledChoices'];
      locked: boolean;
      ratingOf: typeof ratingOf;
    }
  ): ReactNode[] =>
    messages.map((message, index) => {
      const layout = view.layouts[index];
      if (!layout) return null;
      const isUser = message.actor === 'user';
      return (
        <ChatMessageView
          key={message.id}
          message={message}
          layout={layout}
          ticks={isUser ? getTicks(messages, index) : undefined}
          picked={view.picks.get(message.id)}
          unavailable={view.unavailable[message.nodeId]}
          rating={view.ratingOf(message)}
          locked={view.locked}
          cards={cards}
          speaker={isUser ? t('chatbot.you') : tt(title)}
          language={language}
        />
      );
    });

  /** A History row's opening line: the first pick's label or the first typed text. */
  const openingLine = (row: ChatConversationSummary): string => {
    const opening = row.opening;
    if (opening?.type === 'text') return tt(opening.text);
    if (opening?.type === 'userText') return opening.value;
    return '';
  };

  // While the bot works with nothing on screen yet (a lookup shows its own dots in its bubble).
  const typingShown =
    (speaking || busy) &&
    !(
      lastMessage?.actor === 'bot' &&
      lastMessage.outputs.some((output) => output.type === 'pending')
    );
  const listening = dictationState.status === 'listening';
  const dictationBusy =
    dictationState.status === 'installing' || dictationState.status === 'checking';
  const micShown = dictationState.available && !filled;
  const typingPlaceholder = !typingOpen
    ? t('chatbot.typeClosed')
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
          onCloseAutoFocus={returnFocusOnClose}
          dismissOnOutside={compact}
        >
          <ChatPanelProvider value={panel}>
            <header style={compact ? headerCompactStyle : headerStyle}>
              {historyView !== null ? (
                <Button
                  variant="ghost"
                  display="full"
                  icon={ArrowLeft}
                  style={rtl ? backButtonRtlStyle : headerButtonStyle}
                  aria-label={t('chatbot.history.back')}
                  title={t('chatbot.history.back')}
                  onClick={closeHistory}
                />
              ) : null}
              <span style={avatarSmallStyle} aria-hidden="true">
                {avatar({ speaking, open, placement: 'header', t })}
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
                {history ? (
                  <Button
                    variant="ghost"
                    display="full"
                    icon={HistoryIcon}
                    style={headerButtonStyle}
                    aria-label={t('chatbot.history.open')}
                    title={t('chatbot.history.open')}
                    disabled={busy || opening}
                    onClick={openHistory}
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
                    disabled={paced.messages.length === 0}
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
                <div style={welcome ? logContentWelcomeStyle : logContentStyle}>
                  {welcome ? (
                    <ChatWelcome
                      messages={paced.messages}
                      avatar={avatar}
                      speaking={speaking}
                      name={tt(title)}
                      ratingOf={ratingOf}
                      unavailable={disabledChoices}
                      locked={repliesLocked}
                      typing={typingShown}
                      compact={compact}
                    />
                  ) : opening || historyView !== null ? null : (
                    renderMessages(paced.messages, {
                      picks,
                      layouts,
                      unavailable: disabledChoices,
                      locked: repliesLocked,
                      ratingOf,
                    })
                  )}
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
                            <li key={row.conversationId}>
                              <Button
                                variant="ghost"
                                display="full"
                                fullWidth
                                wrap
                                style={historyRowStyle}
                                onClick={() => openPast(row.conversationId)}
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
                  {historyView?.at === 'past' && historyView.messages !== null ? (
                    historyView.failed ? (
                      <Text
                        as="p"
                        variant="muted"
                        level="caption"
                        role="status"
                        style={historyNoteStyle}
                      >
                        {t('chatbot.history.failed')}
                      </Text>
                    ) : (
                      renderMessages(historyView.messages, {
                        picks: getChoicePicks(historyView.messages),
                        layouts: getMessageLayouts(historyView.messages),
                        unavailable: {},
                        locked: true,
                        ratingOf: (message) =>
                          isChatAnswer(message)
                            ? {
                                value: historyView.ratings[message.id] ?? null,
                                onRate: (value: ChatRating | null) => ratePast(message, value),
                                disabled: busy,
                              }
                            : undefined,
                      })
                    )
                  ) : null}
                  {opening ||
                  !historyLoaded ||
                  (historyView === null && typingShown && !welcome) ? (
                    <div
                      style={
                        !opening && historyView === null && lastShown?.actor === 'bot'
                          ? typingRowGroupedStyle
                          : typingRowStyle
                      }
                    >
                      <ChatTypingBubble
                        label={t('chatbot.status.typing')}
                        tail={opening || historyView !== null || lastShown?.actor !== 'bot'}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
              {atBottom || welcome || historyView?.at === 'list' ? null : (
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
                label={t('chatbot.typePlaceholder')}
                placeholder={
                  historyView !== null ? t('chatbot.history.readOnly') : typingPlaceholder
                }
                maxLength={CHAT_ROUTE.TEXT_MAX}
                disabled={!typingOpen || busy || historyView !== null}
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
                    disabled={!typingOpen || busy || historyView !== null}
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
            {!typingOpen && typingLimitReached ? (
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
