// packages/features/ai/src/chatbot/editor/helpers.ts

/**
 * @fileoverview Chat tree editor helpers
 * @description Small pure helpers shared by the editor components: reading a text of the draft
 * (or of a quoted namespace), translating a validation problem. No React.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ChatTreeDocument } from '@donotdev/core';

import { isQuotedChatKey } from '../document';
import type { ChatTreeIssue } from '../validateTree';
import type { ChatEditorTranslate } from './conditions';

/** Reads a raw text (no interpolation) of another namespace in a language. */
export type ChatQuotedTextReader = (
  language: string,
  namespace: string,
  key: string
) => string | undefined;

/**
 * The raw text of a key in a language (placeholders left as `{{name}}`): from the draft for a
 * tenant key, from its namespace for a quoted key (`ns:key`).
 *
 * @param document - Draft
 * @param language - Language
 * @param key - `ChatText.key`
 * @param readQuoted - Reader of other namespaces (the app's i18n resources)
 * @returns Text, or undefined when there is none
 */
export function readChatText(
  document: ChatTreeDocument,
  language: string,
  key: string,
  readQuoted: ChatQuotedTextReader
): string | undefined {
  if (!isQuotedChatKey(key)) return document.messages[language]?.[key];
  const at = key.indexOf(':');
  return readQuoted(language, key.slice(0, at), key.slice(at + 1));
}

/**
 * A validation problem in the admin's language (`chatbotEditor.issue.*`).
 *
 * @param issue - Problem
 * @param t - Translate (`ai` namespace)
 * @param languageName - Display name of a language code (the `language` param of `missingText`)
 * @returns Sentence
 */
export function translateChatIssue(
  issue: ChatTreeIssue,
  t: ChatEditorTranslate,
  languageName: (language: string) => string
): string {
  if (issue.code === 'missingTarget' && issue.params.target === '') {
    return t('chatbotEditor.issue.noTarget');
  }
  const { language } = issue.params;
  const text = t(`chatbotEditor.issue.${issue.code}`, {
    ...issue.params,
    ...(typeof language === 'string'
      ? { language: languageName(language) }
      : {}),
  });
  // A problem of one audience's cut tree says which audience.
  return issue.audience === undefined
    ? text
    : t('chatbotEditor.issueAudience', {
        audience: t(`chatbotEntities.options.audience.${issue.audience}`),
        issue: text,
      });
}
