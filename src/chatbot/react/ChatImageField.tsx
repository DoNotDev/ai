'use client';
// packages/features/ai/src/chatbot/react/ChatImageField.tsx

/**
 * @fileoverview Chat image field
 * @description One picture for an `image` ask field: pick, paste or drop it; the type and size
 * are checked against the field before the app's `uploadImage` runs; a preview shows the picked
 * file; the answer is the reference the upload returned. The live field's file input carries
 * `data-chat-image`: the typing bar's attach icon opens it.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, DragEvent } from 'react';
import { ImagePlus, X } from 'lucide-react';

import { Button, Stack, Text } from '@donotdev/components';

import type { ChatImageUploader } from './types';

/** The `image` variant of an ask field. */
export interface ChatImageFieldSpec {
  id: string;
  accept: readonly string[];
  maxBytes: number;
}

/** Translated labels of the image field. */
export interface ChatImageLabels {
  choose: string;
  remove: string;
  uploading: string;
  /** Hint under the button, from the field's accepted types and size limit. */
  limits: (types: string, size: string) => string;
  badType: (types: string) => string;
  tooLarge: (size: string) => string;
  failed: string;
}

/** `image/jpeg` → `JPEG`. */
const typeName = (mime: string) => (mime.split('/')[1] ?? mime).toUpperCase();

/** Bytes as `5 MB` / `800 KB` in the UI language. */
function sizeText(bytes: number, language: string): string {
  const megabytes = bytes / (1024 * 1024);
  return megabytes >= 1
    ? new Intl.NumberFormat(language, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(megabytes)
    : new Intl.NumberFormat(language, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }).format(bytes / 1024);
}

/** Props of {@link ChatImageField}. */
export interface ChatImageFieldProps {
  field: ChatImageFieldSpec;
  active: boolean;
  conversationId: string;
  upload: ChatImageUploader;
  labels: ChatImageLabels;
  /** Accessible name of the field (its translated label). */
  label: string;
  /** UI language (number formatting). */
  language: string;
  focusTarget: boolean;
  /** Called with the uploaded reference, or `''` when the picture is removed. */
  onChange: (value: string) => void;
}

const previewStyle = {
  display: 'block',
  maxWidth: '100%',
  maxHeight: 'calc(3.5 * var(--touch-target))',
  borderRadius: 'var(--radius-surface)',
  objectFit: 'contain',
} as const;

const hiddenInputStyle = { display: 'none' } as const;

const pillStyle = { borderRadius: 'var(--radius-full)' } as const;

/** Picture field of an `ask` node. */
export function ChatImageField({
  field,
  active,
  conversationId,
  upload,
  labels,
  label,
  language,
  focusTarget,
  onChange,
}: ChatImageFieldProps) {
  const types = field.accept.map(typeName).join(', ');
  const size = sizeText(field.maxBytes, language);
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The preview URL belongs to this field: freed when replaced or unmounted.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview]
  );

  const take = (file: File) => {
    if (!active || busy) return;
    if (!field.accept.includes(file.type)) {
      setProblem(labels.badType(types));
      return;
    }
    if (file.size > field.maxBytes) {
      setProblem(labels.tooLarge(size));
      return;
    }
    setProblem(null);
    setBusy(true);
    upload(file, { fieldId: field.id, conversationId }).then(
      (reference) => {
        setBusy(false);
        setPreview(URL.createObjectURL(file));
        onChange(reference);
      },
      (error: unknown) => {
        setBusy(false);
        console.error('[ChatBot] image upload failed', error);
        setProblem(labels.failed);
      }
    );
  };

  const fromList = (files: FileList | null) => {
    const file = files?.[0];
    if (file) take(file);
  };

  const handlePaste = (event: ClipboardEvent) => {
    const file = [...event.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    take(file);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    fromList(event.dataTransfer.files);
  };

  const remove = () => {
    setPreview(null);
    setProblem(null);
    onChange('');
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <Stack
      gap="tight"
      onPaste={handlePaste}
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept={field.accept.join(',')}
        aria-label={label}
        style={hiddenInputStyle}
        disabled={!active}
        data-chat-image=""
        onChange={(event) => fromList(event.currentTarget.files)}
      />
      {preview ? (
        <Stack direction="row" gap="tight" align="start">
          <img src={preview} alt={label} style={previewStyle} />
          <Button
            variant="ghost"
            display="compact"
            icon={X}
            aria-label={labels.remove}
            tooltip={labels.remove}
            disabled={!active}
            onClick={remove}
          />
        </Stack>
      ) : (
        <Button
          variant="outline"
          icon={ImagePlus}
          style={pillStyle}
          loading={busy}
          loadingText={labels.uploading}
          disabled={!active}
          data-chat-focus={focusTarget ? '' : undefined}
          onClick={() => inputRef.current?.click()}
        >
          {labels.choose}
        </Button>
      )}
      <Text as="span" variant="muted" level="caption">
        {labels.limits(types, size)}
      </Text>
      {problem ? (
        <Text as="span" level="caption" role="alert" variant="destructive">
          {problem}
        </Text>
      ) : null}
    </Stack>
  );
}
