'use client';
// packages/features/ai/src/chatbot/editor/ChatTextEditor.tsx

/**
 * @fileoverview Text of one key, every language
 * @description Edits one `ChatText` key of the tenant namespace in each language of the editor:
 * one field per language, saved to the draft when it loses focus. The live values the text must
 * keep (`{{placeholders}}`) are listed under each field; an edit that drops one is refused and
 * says which. The live values the app supplies (and the text's own params) are offered as
 * buttons that insert `{{name}}` at the cursor. A quoted key (`ns:key`) shows its texts read-only: its namespace owns them.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useId, useRef, useState } from 'react';

import {
  Button,
  FieldMessage,
  Label,
  Stack,
  Text,
  Textarea,
  fieldMessageAria,
} from '@donotdev/components';
import type { ChatText, ChatTreeDocument } from '@donotdev/core';

import { getRequiredPlaceholders, isQuotedChatKey } from '../document';
import type { ChatEditorTranslate } from './conditions';
import type { ChatEditorParam } from './context';
import { readChatText } from './helpers';
import type { ChatQuotedTextReader } from './helpers';

/** Props of {@link ChatTextEditor}. */
export interface ChatTextEditorProps {
  text: ChatText;
  /** What the text is (translated: "Button label"). */
  label: string;
  languages: readonly string[];
  draft: ChatTreeDocument;
  base: ChatTreeDocument | null;
  /** Saves a text; returns the placeholders it would drop (then nothing was saved). */
  onCommit: (language: string, key: string, text: string) => string[];
  t: ChatEditorTranslate;
  readQuoted: ChatQuotedTextReader;
  /** Language display names. */
  languageName: (language: string) => string;
  /** Live values the app supplies (`registry.params`), offered for insertion. */
  liveParams: readonly ChatEditorParam[];
}

const textareaStyle = { resize: 'vertical' } as const;

/**
 * Editor of one text in every language.
 *
 * @param props - Text, languages, draft and commit callback
 * @returns The fields
 */
export function ChatTextEditor({
  text,
  label,
  languages,
  draft,
  base,
  onCommit,
  t,
  readQuoted,
  languageName,
  liveParams,
}: ChatTextEditorProps) {
  const id = useId();
  const [dropped, setDropped] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  const fields = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const quoted = isQuotedChatKey(text.key);
  const insertable: readonly ChatEditorParam[] = [
    ...liveParams,
    ...Object.keys(text.params ?? {})
      .filter((name) => !liveParams.some((param) => param.name === name))
      .map((name) => ({ name, label: name })),
  ];
  const commit = (language: string, next: string) => {
    const result = onCommit(language, text.key, next);
    setDropped((current) => ({ ...current, [language]: result }));
  };
  /** Inserts `{{name}}` at the cursor (or over the selection) and saves. */
  const insert = (language: string, name: string) => {
    const field = fields.current[language];
    if (!field) return;
    field.setRangeText(
      `{{${name}}}`,
      field.selectionStart,
      field.selectionEnd,
      'end'
    );
    commit(language, field.value);
    field.focus();
  };

  return (
    <Stack gap="tight" role="group" aria-labelledby={`${id}-title`}>
      <Text id={`${id}-title`} weight="semibold">
        {label}
      </Text>
      <Text level="caption" variant="muted">
        {text.key}
      </Text>
      {quoted && (
        <Text level="small" variant="muted">
          {t('chatbotEditor.quoted', {
            namespace: text.key.slice(0, text.key.indexOf(':')),
          })}
        </Text>
      )}
      {languages.map((language) => {
        const value = readChatText(draft, language, text.key, readQuoted) ?? '';
        if (quoted) {
          return (
            <Stack key={language} gap="none">
              <Text level="small" weight="medium">
                {languageName(language)}
              </Text>
              <Text>{value || t('chatbotEditor.missingText')}</Text>
            </Stack>
          );
        }
        const fieldId = `${id}-${language}`;
        const messageId = `${fieldId}-message`;
        const required = getRequiredPlaceholders(
          base,
          draft.tree,
          language,
          text.key
        );
        const lost = dropped[language] ?? [];
        const error =
          lost.length > 0
            ? t('chatbotEditor.droppedPlaceholders', {
                names: lost.map((name) => `{{${name}}}`).join(' '),
              })
            : undefined;
        const helperText =
          required.length > 0
            ? t('chatbotEditor.placeholders', {
                names: required.map((name) => `{{${name}}}`).join(' '),
              })
            : undefined;
        return (
          <Stack key={language} gap="none">
            <Label htmlFor={fieldId}>{languageName(language)}</Label>
            <Textarea
              key={`${text.key}:${draft.version}`}
              ref={(element) => {
                fields.current[language] = element;
              }}
              id={fieldId}
              lang={language}
              rows={2}
              style={textareaStyle}
              defaultValue={value}
              {...fieldMessageAria({ id: messageId, error, helperText })}
              onBlur={(event) => {
                const next = event.currentTarget.value;
                if (next === value && lost.length === 0) return;
                commit(language, next);
              }}
            />
            {insertable.length > 0 && (
              <Stack
                direction="row"
                gap="tight"
                wrap="wrap"
                role="group"
                aria-label={t('chatbotEditor.liveValues')}
              >
                {insertable.map((param) => (
                  <Button
                    key={param.name}
                    variant="ghost"
                    aria-label={t('chatbotEditor.insertValue', {
                      label: param.label,
                    })}
                    tooltip={t('chatbotEditor.insertValue', {
                      label: param.label,
                    })}
                    onClick={() => insert(language, param.name)}
                  >
                    {`{{${param.name}}}`}
                  </Button>
                ))}
              </Stack>
            )}
            <FieldMessage
              id={messageId}
              error={error}
              helperText={helperText}
            />
          </Stack>
        );
      })}
    </Stack>
  );
}
