'use client';
// packages/features/ai/src/chatbot/react/ChatForm.tsx

/**
 * @fileoverview Chat form
 * @description Renders an `ask` node: toggle chips (single: one pressed), toggle chips (multi), text
 * fields (an e-mail input for `format: 'email'`) and image fields (pick, paste or drop, uploaded by
 * the app). The submit button is enabled once every required field is filled.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { Button, Input, Stack, Text, Toggle } from '@donotdev/components';
import type { ChatAnswers, ChatAskField, ChatText } from '@donotdev/core';

import { buildAnswers, isFormComplete } from './helpers';
import type { ChatFormValues } from './helpers';
import { ChatImageField } from './ChatImageField';
import type { ChatImageLabels } from './ChatImageField';
import { ChatTextField } from './ChatTextField';
import type { ChatImageUploader } from './types';

/** Props of {@link ChatForm}. */
export interface ChatFormProps {
  fields: readonly ChatAskField[];
  submit: ChatText;
  /** False once answered or superseded: everything renders disabled. */
  active: boolean;
  /** Translates a tenant text. */
  tt: (text: ChatText) => string;
  /** Translated "required" mark. */
  requiredLabel: string;
  /** Conversation the uploads belong to. */
  conversationId: string;
  /** The app's uploader; required when a field is `image`. */
  upload: ChatImageUploader | undefined;
  imageLabels: ChatImageLabels;
  /** UI language (number formatting of size limits). */
  language: string;
  onSubmit: (answers: ChatAnswers) => void;
}

/** Option chips and the submit button: pill-shaped whatever the theme's radius. */
const chipStyle = { borderRadius: 'var(--radius-full)' } as const;

/** The uploader an image field needs: missing is a configuration error (fail loud). */
function requireUploader(
  upload: ChatImageUploader | undefined,
  fieldId: string
): ChatImageUploader {
  if (!upload) {
    throw new Error(
      `[ChatBot] image field "${fieldId}" needs the "uploadImage" prop`
    );
  }
  return upload;
}

/** Guided-question form of an `ask` node. */
export function ChatForm({
  fields,
  submit,
  active,
  tt,
  requiredLabel,
  conversationId,
  upload,
  imageLabels,
  language,
  onSubmit,
}: ChatFormProps) {
  const formId = useId();
  const [chosen, setChosen] = useState<ChatFormValues>({});
  const [textFilled, setTextFilled] = useState<Record<string, boolean>>({});
  const textRefs = useRef<
    Record<string, HTMLTextAreaElement | HTMLInputElement | null>
  >({});

  const trackFilled = (fieldId: string, value: string) => {
    const filled = value.trim() !== '';
    setTextFilled((prev) =>
      prev[fieldId] === filled ? prev : { ...prev, [fieldId]: filled }
    );
  };

  const readValues = (): ChatFormValues => {
    const values: Record<string, string | readonly string[]> = { ...chosen };
    for (const field of fields) {
      if (field.kind === 'text') {
        values[field.id] = textRefs.current[field.id]?.value ?? '';
      }
    }
    return values;
  };

  // Text values live in the DOM; `textFilled` only re-renders when a field turns (non-)empty.
  const complete = isFormComplete(fields, {
    ...chosen,
    ...Object.fromEntries(
      fields
        .filter((field) => field.kind === 'text')
        .map((field) => [field.id, textFilled[field.id] ? 'x' : ''])
    ),
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(buildAnswers(fields, readValues()));
  };

  const firstField = fields[0]?.id;

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Stack gap="medium">
        {fields.map((field) => (
          <Stack
            key={field.id}
            gap="tight"
            role="group"
            aria-labelledby={`${formId}-${field.id}`}
          >
            <Text
              as="span"
              id={`${formId}-${field.id}`}
              level="small"
              weight="semibold"
            >
              {tt(field.label)}
              {field.required ? (
                <Text as="span" variant="muted">
                  {' '}
                  ({requiredLabel})
                </Text>
              ) : null}
            </Text>
            {field.kind === 'image' ? (
              <ChatImageField
                field={field}
                active={active}
                conversationId={conversationId}
                upload={requireUploader(upload, field.id)}
                labels={imageLabels}
                label={tt(field.label)}
                language={language}
                focusTarget={active && field.id === firstField}
                onChange={(value) =>
                  setChosen((prev) => ({ ...prev, [field.id]: value }))
                }
              />
            ) : field.kind === 'text' && field.format === 'email' ? (
              <Input
                type="email"
                name={field.id}
                autoComplete="email"
                inputMode="email"
                aria-label={tt(field.label)}
                placeholder={field.placeholder ? tt(field.placeholder) : undefined}
                maxLength={field.maxLength}
                disabled={!active}
                data-chat-focus={active && field.id === firstField ? '' : undefined}
                ref={(node) => {
                  textRefs.current[field.id] = node;
                }}
                onInput={(event) => trackFilled(field.id, event.currentTarget.value)}
              />
            ) : field.kind === 'text' ? (
              <ChatTextField
                name={field.id}
                label={tt(field.label)}
                placeholder={field.placeholder ? tt(field.placeholder) : undefined}
                maxLength={field.maxLength}
                rows={3}
                disabled={!active}
                focusTarget={active && field.id === firstField}
                ref={(node) => {
                  textRefs.current[field.id] = node;
                }}
                onFilledChange={(filled) =>
                  setTextFilled((prev) => ({ ...prev, [field.id]: filled }))
                }
              />
            ) : (
              <Stack direction="row" gap="tight" wrap="wrap" overflow="visible">
                {field.options.map((option, index) => {
                  const current = chosen[field.id];
                  const pressed =
                    field.kind === 'single'
                      ? current === option.value
                      : Array.isArray(current) && current.includes(option.value);
                  return (
                    <Toggle
                      key={option.value}
                      variant="outline"
                      style={chipStyle}
                      pressed={pressed}
                      disabled={!active}
                      data-chat-focus={
                        active && field.id === firstField && index === 0
                          ? ''
                          : undefined
                      }
                      onPressedChange={(next) =>
                        setChosen((prev) => {
                          if (field.kind === 'single') {
                            return { ...prev, [field.id]: option.value };
                          }
                          const list = (prev[field.id] as readonly string[] | undefined) ?? [];
                          return {
                            ...prev,
                            [field.id]: next
                              ? [...list, option.value]
                              : list.filter((value) => value !== option.value),
                          };
                        })
                      }
                    >
                      {tt(option.label)}
                    </Toggle>
                  );
                })}
              </Stack>
            )}
          </Stack>
        ))}
        <Button
          type="submit"
          variant="primary"
          style={chipStyle}
          disabled={!active || !complete}
        >
          {tt(submit)}
        </Button>
      </Stack>
    </form>
  );
}
