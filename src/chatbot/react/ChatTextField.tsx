'use client';
// packages/features/ai/src/chatbot/react/ChatTextField.tsx

/**
 * @fileoverview Chat text field
 * @description Uncontrolled textarea that grows with its text (up to five lines, then scrolls;
 * no scrollbar before that), sized when it appears (the placeholder is never clipped), and a
 * character counter shown once the text nears its limit. Two looks: a form field (forms), or the
 * typing bar's pill (`pill`: fully rounded, no border of its own, one focus ring on the pill,
 * `leading` controls inside it, `trailing` controls outside it, WhatsApp-like). Only the counter,
 * the "filled" flag and the pill's focus live in React state; the value stays in the DOM and is
 * read at submit time.
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, Ref } from 'react';

import { Stack, Text, Textarea } from '@donotdev/components';

import { useChatShell } from './shell';

/** Share of `maxLength` from which the counter shows (before that it is noise). */
const COUNTER_FROM = 0.8;

/** Five lines of text plus the field's block padding: past that the field scrolls. */
const MAX_HEIGHT =
  'calc(5 * var(--line-height) * var(--font-size-input) + 2 * var(--gap-sm))';

/** Form field: grows with its text, never dragged by hand, no scrollbar before five lines. */
const textareaStyle = {
  resize: 'none',
  maxHeight: MAX_HEIGHT,
  overflowY: 'hidden',
  borderRadius: 'var(--radius-interactive)',
} as const;

/** Typing bar field: bare (the pill draws the surface), one line high when empty. */
const pillTextareaStyle = {
  resize: 'none',
  maxHeight: MAX_HEIGHT,
  overflowY: 'hidden',
  flex: '1 1 auto',
  minWidth: 0,
  paddingInline: 'var(--gap-sm)',
  lineHeight: 'var(--line-height)',
} as const;

/**
 * The pill: fully rounded, as high as the round send button, in `--card` on the typing bar's
 * `--chat-bar` (WhatsApp: a white pill on a grey bar).
 */
const pillStyle = {
  display: 'flex',
  alignItems: 'flex-end',
  flex: '1 1 auto',
  minWidth: 0,
  minHeight: 'var(--touch-target)',
  paddingInline: 'var(--gap-sm)',
  borderRadius: 'calc(var(--touch-target) / 2)',
  background: 'var(--card)',
  color: 'var(--card-foreground)',
} as const;

const pillFocusedStyle = {
  ...pillStyle,
  boxShadow: 'var(--shadow-focus)',
} as const;

/** Controls inside the pill (attach), centred on its one-line height. */
const leadingStyle = {
  display: 'flex',
  alignItems: 'center',
  minHeight: 'var(--touch-target)',
  flex: '0 0 auto',
} as const;

/**
 * Fits the textarea's height to its content (`maxHeight` caps it; past that it scrolls, and
 * only then shows a scrollbar).
 */
function fitHeight(field: HTMLTextAreaElement) {
  field.style.height = 'auto';
  const height = field.scrollHeight + field.offsetHeight - field.clientHeight;
  field.style.height = `${height}px`;
  field.style.overflowY =
    field.scrollHeight > field.clientHeight + 1 ? 'auto' : 'hidden';
}

/** Props of {@link ChatTextField}. */
export interface ChatTextFieldProps {
  /** Field name (form field id). */
  name: string;
  /** Accessible name (already translated). */
  label: string;
  placeholder?: string;
  maxLength: number;
  /** Lines shown when empty. Default 1. */
  rows?: number;
  disabled?: boolean;
  /** Focus target marker for the panel's focus management. */
  focusTarget?: boolean;
  /** The typing bar's pill look (rounded surface, no border, one focus ring). Default false. */
  pill?: boolean;
  /** Pill only: controls inside the pill, before the text (e.g. attach). */
  leading?: ReactNode;
  /** Controls beside the field, aligned with its last line (e.g. the round send button). */
  trailing?: ReactNode;
  /** Called only when the field turns empty or non-empty. */
  onFilledChange?: (filled: boolean) => void;
  /**
   * Called when the field turns disabled while it had the focus (a disabled field never keeps
   * the ring or the focus): the owner moves the focus somewhere meaningful.
   */
  onFocusLost?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  ref?: Ref<HTMLTextAreaElement>;
}

/**
 * Textarea with `maxLength`, growing with its text; a `{{count}}/{{max}}` counter appears from
 * 80 % of `maxLength` (never on a disabled field). Code that sets the value must dispatch an
 * `input` event (height, counter, filled flag follow it).
 */
export function ChatTextField({
  name,
  label,
  placeholder,
  maxLength,
  rows = 1,
  disabled,
  focusTarget,
  pill = false,
  leading,
  trailing,
  onFilledChange,
  onFocusLost,
  onKeyDown,
  ref,
}: ChatTextFieldProps) {
  const { t } = useChatShell().useTranslation('ai');
  const counterId = useId();
  const [count, setCount] = useState(0);
  const [focused, setFocused] = useState(false);
  const filled = useRef(false);
  const own = useRef<HTMLTextAreaElement | null>(null);
  // A disabled field takes no text: no counter.
  const showCounter = !disabled && count >= maxLength * COUNTER_FROM;

  // Sized when it appears: the empty field is exactly one line (or `rows`), never clipped.
  useEffect(() => {
    if (own.current) fitHeight(own.current);
  }, []);

  // Browsers send no blur when a focused field turns disabled: drop the ring and hand the focus on.
  useEffect(() => {
    if (!disabled || !focused) return;
    setFocused(false);
    onFocusLost?.();
  }, [disabled, focused, onFocusLost]);

  const setRefs = (element: HTMLTextAreaElement | null) => {
    own.current = element;
    if (typeof ref === 'function') ref(element);
    else if (ref) ref.current = element;
  };

  const field = (
    <Textarea
      ref={setRefs}
      name={name}
      bare={pill || undefined}
      aria-label={label}
      aria-describedby={showCounter ? counterId : undefined}
      placeholder={placeholder}
      maxLength={maxLength}
      rows={rows}
      disabled={disabled}
      style={pill ? pillTextareaStyle : textareaStyle}
      data-chat-focus={focusTarget ? '' : undefined}
      onKeyDown={onKeyDown}
      onFocus={pill ? () => setFocused(true) : undefined}
      onBlur={pill ? () => setFocused(false) : undefined}
      onInput={(event) => {
        const element = event.currentTarget;
        fitHeight(element);
        setCount(element.value.length);
        const isFilled = element.value.trim() !== '';
        if (isFilled !== filled.current) {
          filled.current = isFilled;
          onFilledChange?.(isFilled);
        }
      }}
    />
  );

  const shown = pill ? (
    <div style={focused && !disabled ? pillFocusedStyle : pillStyle}>
      {leading ? <span style={leadingStyle}>{leading}</span> : null}
      {field}
    </div>
  ) : (
    field
  );

  return (
    <Stack gap="none">
      {trailing ? (
        <Stack direction="row" gap="tight" align="end">
          {pill ? shown : <Stack flex={1}>{shown}</Stack>}
          {trailing}
        </Stack>
      ) : (
        shown
      )}
      {showCounter ? (
        <Text
          as="span"
          id={counterId}
          variant="muted"
          level="caption"
          textAlign="end"
        >
          {t('chatbot.characterCount', { count, max: maxLength })}
        </Text>
      ) : null}
    </Stack>
  );
}
