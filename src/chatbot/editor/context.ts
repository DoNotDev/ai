// packages/features/ai/src/chatbot/editor/context.ts

/**
 * @fileoverview Chat tree editor shared types
 * @description The translated context the editor's panels share (built from the host contract).
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type { ChatHostContract } from '@donotdev/core';

import type { ChatEditorFact, ChatEditorTranslate } from './conditions';
import type { ChatQuotedTextReader } from './helpers';

/** A live text value offered in the editor. */
export interface ChatEditorParam {
  /** Placeholder name (`minimum` for `{{minimum}}`). */
  name: string;
  /** Translated label shown to the admin (`Minimum order`). */
  label: string;
}

/** A contract name offered in a select: the name and its translated label. */
export interface ChatEditorOption {
  value: string;
  label: string;
}

/** What every editor panel needs (built once per render by `ChatTreeEditor`). */
export interface ChatEditorContext {
  /** Languages edited (document languages). */
  languages: readonly string[];
  t: ChatEditorTranslate;
  /** UI language of the admin. */
  uiLanguage: string;
  readQuoted: ChatQuotedTextReader;
  languageName: (language: string) => string;
  /** Contract facts (translated labels) plus the engine's own. */
  facts: readonly ChatEditorFact[];
  /** Contract actions, translated labels. */
  actions: readonly ChatEditorOption[];
  /** Contract lookups (resolve nodes), translated labels. */
  lookups: readonly ChatEditorOption[];
  /** Contract sources (propose steps), translated labels. */
  sources: readonly ChatEditorOption[];
  /** Contract live values, translated labels. */
  params: readonly ChatEditorParam[];
  /** The host contract the tree is written against. */
  contract: ChatHostContract;
}
