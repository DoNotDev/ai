// packages/features/ai/src/chatbot/editor/store.ts

/**
 * @fileoverview Chat tree editor store
 * @description The editor's state (Zustand, `createDoNotDevStore`): the base document (published
 * version; none before the first publish), the draft being edited, selection, language,
 * save/publish status, undo / redo history. Edits are the pure functions of `edits.ts` (and
 * `workshop.ts`) applied to the draft, each one undoable; storage is a document source: by default
 * the bot's CRUD calls (`../storage`: draft row, release rows then version row), or the host's own
 * (`ChatTreeDocumentSource`). One editor per page (singleton store).
 *
 * @version 0.4.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { createDoNotDevStore } from '@donotdev/core';
import type {
  ChatAudience,
  ChatCondition,
  ChatReplyId,
  ChatHostContract,
  ChatNode,
  ChatNodeKind,
  ChatTreeDocument,
} from '@donotdev/core';

import {
  createEmptyChatTreeDocument,
  validateChatTreeDocument,
} from '../document';
import {
  loadChatDraft,
  loadPublishedChatDocument,
  publishChatDocument,
  saveChatDraft,
} from '../storage';
import {
  addChatActionLabel,
  addChatGenerateText,
  addChatChoice,
  addChatNode,
  addChatPromptIntent,
  addChatReply,
  addChatScopeLine,
  moveChatChoice,
  removeChatChoice,
  removeChatGenerateText,
  removeChatNode,
  removeChatReply,
  removeChatScopeLine,
  removeUnreferencedChatTexts,
  setChatChoice,
  setChatFallback,
  setChatNode,
  setChatScopeCondition,
  setChatText,
  setChatTextCondition,
  setChatWelcome,
  addChatTextWording,
  removeChatTextWording,
} from './edits';
import type { ChatNodeDefaults } from './edits';

/**
 * Where the editor loads, saves and publishes its document. Default: the app bot's CRUD storage
 * ({@link chatbotDocumentSource}); a host that keeps its trees elsewhere (one tree per client, its
 * own table and versions) passes its own.
 */
export interface ChatTreeDocumentSource {
  /**
   * The stored draft (null: none) and the published version (null: never published). The editor
   * edits the draft, else the published version, else an empty document
   * (`createEmptyChatTreeDocument(bot)`).
   */
  load(): Promise<{
    draft: ChatTreeDocument | null;
    published: ChatTreeDocument | null;
  }>;
  /** Stores the draft ("Save draft"; also before a publish), host contract written in. */
  saveDraft(document: ChatTreeDocument): Promise<void>;
  /** Publishes the (already saved) document; returns the stored version, `version` = its new number. */
  publish(document: ChatTreeDocument): Promise<ChatTreeDocument>;
}

/**
 * The default document source: the bot's rows through the CRUD layer (`loadChatDraft`,
 * `loadPublishedChatDocument`, `saveChatDraft`, `publishChatDocument`).
 *
 * @param bot - Bot id (`appConfig.ai.chatbot.bot`)
 * @returns Source
 */
export const chatbotDocumentSource = (bot: string): ChatTreeDocumentSource => ({
  load: async () => {
    const [published, draft] = await Promise.all([
      loadPublishedChatDocument(bot),
      loadChatDraft(bot),
    ]);
    return { draft, published };
  },
  saveDraft: (document) => saveChatDraft(document),
  publish: (document) => publishChatDocument(document),
});

/** Drafts kept for undo (older ones are dropped). */
export const CHAT_EDITOR_HISTORY_MAX = 200;

/** What failed last (the editor shows a translated message; details go to the console). */
export type ChatTreeEditorErrorKind =
  'load' | 'save' | 'publish' | 'invalid' | 'edit';

/** State and actions of the editor store. */
export interface ChatTreeEditorState {
  /** Published version (null before the first publish): placeholder guard, version shown. */
  base: ChatTreeDocument | null;
  /** Document being edited. */
  draft: ChatTreeDocument | null;
  /** Edits not saved through the store yet. */
  dirty: boolean;
  selectedNodeId: string | null;
  /** Language shown on the canvas. */
  language: string;
  status: 'idle' | 'loading' | 'saving' | 'publishing';
  error: ChatTreeEditorErrorKind | null;
  /** Where the document was loaded from (saves and publishes go there too); null before a load. */
  source: ChatTreeDocumentSource | null;
  /** Drafts before each edit, oldest first (at most {@link CHAT_EDITOR_HISTORY_MAX}); `undo` goes back one. */
  past: readonly ChatTreeDocument[];
  /** Drafts undone, most recent last; `redo` brings the last one back. Cleared by a new edit. */
  future: readonly ChatTreeDocument[];

  /**
   * Loads the draft (else the published version, else an empty document,
   * `createEmptyChatTreeDocument(bot)`) from `source` (default: the bot's CRUD storage,
   * {@link chatbotDocumentSource}); the base is the published version (null when none). Saves and
   * publishes go to the same source.
   */
  load(bot: string, source?: ChatTreeDocumentSource): Promise<void>;
  /**
   * Starts editing a document already in hand (tests, previews); saves and publishes go to
   * `source` (default: the CRUD storage of the bot `draft.tenantId`).
   */
  open(
    base: ChatTreeDocument | null,
    draft: ChatTreeDocument,
    source?: ChatTreeDocumentSource
  ): void;
  select(nodeId: string | null): void;
  setLanguage(language: string): void;
  clearError(): void;

  /**
   * Applies any pure edit to the draft (one undo step, however many changes it makes). An edit
   * that throws is refused: logged, error `edit`, draft unchanged.
   */
  edit(change: (draft: ChatTreeDocument) => ChatTreeDocument): boolean;
  /** Goes back to the draft before the last edit; false when there is none. */
  undo(): boolean;
  /** Brings back the last undone edit; false when there is none. */
  redo(): boolean;

  /**
   * Sets a text; returns the placeholders it would drop (then nothing changes). `group`: the
   * consecutive edits with the same group are one undo step (a title typed live, committed as the
   * visitor types).
   */
  setText(
    language: string,
    key: string,
    text: string,
    group?: string
  ): string[];
  addNode(
    nodeId: string,
    kind: ChatNodeKind,
    defaults?: ChatNodeDefaults
  ): boolean;
  setNode(nodeId: string, node: ChatNode): boolean;
  removeNode(nodeId: string, clearReferences?: boolean): boolean;
  /** Adds a button to a menu; returns its id (null on failure). */
  addChoice(menuId: string): string | null;
  removeChoice(menuId: string, choiceId: string): boolean;
  moveChoice(menuId: string, choiceId: string, offset: -1 | 1): boolean;
  setChoice(
    menuId: string,
    choiceId: string,
    patch: { next?: string; when?: ChatCondition | null }
  ): boolean;
  /** Gives a prompt without an intent an intent key (`addChatPromptIntent`). */
  addPromptIntent(nodeId: string): boolean;
  /** Gives an action step a button title key (`addChatActionLabel`). */
  addActionLabel(nodeId: string): boolean;
  /** Gives a generate step one more instruction line or source (`addChatGenerateText`). */
  addGenerateText(nodeId: string, part: 'instructions' | 'sources'): boolean;
  /** Removes one instruction line or source of a generate step (`removeChatGenerateText`). */
  removeGenerateText(nodeId: string, part: 'instructions' | 'sources', key: string): boolean;
  /** Sets or clears a level's welcome step (`setChatWelcome`). */
  setWelcome(level: ChatAudience, nodeId: string | undefined): boolean;
  /** Sets or removes the tree's fallback (`setChatFallback`). */
  setFallback(target: string | undefined): boolean;
  /** Adds a scope line (`addChatScopeLine`). */
  addScopeLine(): boolean;
  /** Removes the scope line at `index`. */
  removeScopeLine(index: number): boolean;
  /** Sets who reads one scope line (`null` = everyone). */
  setScopeCondition(index: number, when: ChatCondition | null): boolean;
  /** Gives an engine reply the tree's own line (`addChatReply`). */
  addReply(replyId: ChatReplyId): boolean;
  /** Gives an engine reply back its framework lines (`removeChatReply`). */
  removeReply(replyId: ChatReplyId): boolean;
  /** Sets who sees one line of a node (`null` = everyone). */
  setTextCondition(
    nodeId: string,
    line: number,
    when: ChatCondition | null
  ): boolean;
  /** Adds another wording to a line (`ChatText.alt`, at most `CHAT_TEXT_WORDINGS_MAX` in all). */
  addTextWording(nodeId: string, line: number): boolean;
  /** Removes another wording (`key`, one of the line's `alt`). */
  removeTextWording(nodeId: string, line: number, key: string): boolean;
  /** Removes the texts no step uses and no lookup of `contract` declares (`unreferencedText`). */
  removeUnreferencedTexts(contract: ChatHostContract): boolean;

  /** Saves the draft, with the host contract written into it, to the source (default: the bot's draft row). */
  saveDraft(contract: ChatHostContract): Promise<boolean>;
  /**
   * Publishes the draft (the host contract written into it, saved first) when it has no problem
   * (`validateChatTreeDocument` against the contract, audience cuts included), through the
   * source (default: version N = latest + 1, one release row per used audience x language, then the
   * version row, `publishChatDocument`); the published version becomes base and draft. Returns it, or null
   * (problems: error `invalid`; storage failure: error `publish`, publish again).
   */
  publish(contract: ChatHostContract): Promise<ChatTreeDocument | null>;
}

/**
 * The editor store. `ChatTreeEditor` drives it; read it for custom toolbars
 * (`useChatTreeEditorStore((s) => s.dirty)`).
 */
export const useChatTreeEditorStore = createDoNotDevStore<ChatTreeEditorState>({
  name: 'ai-chat-tree-editor',
  lifecycle: false,
  createStore: (set, get) => {
    /** Group of the last edit applied (see `setText`); any other edit, undo or load ends it. */
    let lastGroup: string | null = null;

    /**
     * Applies a pure edit to the draft (one undo step, or part of the last one when it continues
     * the same `group`); an invalid edit is logged and flagged, never thrown.
     */
    const apply = (
      edit: (draft: ChatTreeDocument) => ChatTreeDocument,
      group: string | null = null
    ): boolean => {
      const { draft, past } = get();
      if (!draft) return false;
      try {
        const next = edit(draft);
        if (next !== draft) {
          const continues = group !== null && group === lastGroup;
          set({
            draft: next,
            dirty: true,
            past: continues
              ? past
              : [...past, draft].slice(-CHAT_EDITOR_HISTORY_MAX),
            future: [],
          });
          lastGroup = group;
        }
        return true;
      } catch (error) {
        console.error('[ChatTreeEditor] edit refused', error);
        set({ error: 'edit' });
        return false;
      }
    };

    return {
      base: null,
      draft: null,
      dirty: false,
      selectedNodeId: null,
      language: '',
      status: 'idle',
      error: null,
      source: null,
      past: [],
      future: [],

      load: async (bot, source = chatbotDocumentSource(bot)) => {
        set({ status: 'loading', error: null, source });
        try {
          const { draft, published } = await source.load();
          const base = published;
          const start = draft ?? base ?? createEmptyChatTreeDocument(bot);
          lastGroup = null;
          set({
            base,
            draft: start,
            dirty: false,
            selectedNodeId: null,
            status: 'idle',
            past: [],
            future: [],
          });
        } catch (error) {
          console.error('[ChatTreeEditor] load failed', error);
          set({ status: 'idle', error: 'load' });
        }
      },
      open: (base, draft, source = chatbotDocumentSource(draft.tenantId)) => {
        lastGroup = null;
        set({
          base,
          draft,
          source,
          dirty: false,
          selectedNodeId: null,
          status: 'idle',
          error: null,
          past: [],
          future: [],
        });
      },
      select: (selectedNodeId) => set({ selectedNodeId }),
      setLanguage: (language) => set({ language }),
      clearError: () => set({ error: null }),

      edit: (change) => apply(change),
      undo: () => {
        lastGroup = null;
        const { draft, past, future } = get();
        const previous = past[past.length - 1];
        if (!draft || !previous) return false;
        set({
          draft: previous,
          dirty: true,
          past: past.slice(0, -1),
          future: [...future, draft],
        });
        return true;
      },
      redo: () => {
        lastGroup = null;
        const { draft, past, future } = get();
        const next = future[future.length - 1];
        if (!draft || !next) return false;
        set({
          draft: next,
          dirty: true,
          past: [...past, draft].slice(-CHAT_EDITOR_HISTORY_MAX),
          future: future.slice(0, -1),
        });
        return true;
      },

      setText: (language, key, text, group) => {
        let dropped: string[] = [];
        apply((draft) => {
          const result = setChatText(draft, get().base, language, key, text);
          dropped = result.dropped;
          return result.document;
        }, group ?? null);
        return dropped;
      },
      addNode: (nodeId, kind, defaults) =>
        apply((draft) => addChatNode(draft, nodeId, kind, defaults)),
      setNode: (nodeId, node) =>
        apply((draft) => setChatNode(draft, nodeId, node)),
      removeNode: (nodeId, clearReferences) => {
        const done = apply((draft) =>
          removeChatNode(draft, nodeId, { clearReferences })
        );
        if (done && get().selectedNodeId === nodeId)
          set({ selectedNodeId: null });
        return done;
      },
      addChoice: (menuId) => {
        let choiceId: string | null = null;
        apply((draft) => {
          const result = addChatChoice(draft, menuId);
          choiceId = result.choiceId;
          return result.document;
        });
        return choiceId;
      },
      removeChoice: (menuId, choiceId) =>
        apply((draft) => removeChatChoice(draft, menuId, choiceId)),
      moveChoice: (menuId, choiceId, offset) =>
        apply((draft) => moveChatChoice(draft, menuId, choiceId, offset)),
      setChoice: (menuId, choiceId, patch) =>
        apply((draft) => setChatChoice(draft, menuId, choiceId, patch)),
      addPromptIntent: (nodeId) =>
        apply((draft) => addChatPromptIntent(draft, nodeId)),
      addActionLabel: (nodeId) => apply((draft) => addChatActionLabel(draft, nodeId)),
      addGenerateText: (nodeId, part) =>
        apply((draft) => addChatGenerateText(draft, nodeId, part)),
      removeGenerateText: (nodeId, part, key) =>
        apply((draft) => removeChatGenerateText(draft, nodeId, part, key)),
      setWelcome: (level, nodeId) => apply((draft) => setChatWelcome(draft, level, nodeId)),
      setFallback: (target) => apply((draft) => setChatFallback(draft, target)),
      addScopeLine: () => apply((draft) => addChatScopeLine(draft)),
      removeScopeLine: (index) => apply((draft) => removeChatScopeLine(draft, index)),
      setScopeCondition: (index, when) =>
        apply((draft) => setChatScopeCondition(draft, index, when)),
      addReply: (replyId) => apply((draft) => addChatReply(draft, replyId)),
      removeReply: (replyId) => apply((draft) => removeChatReply(draft, replyId)),
      setTextCondition: (nodeId, line, when) =>
        apply((draft) => setChatTextCondition(draft, nodeId, line, when)),
      addTextWording: (nodeId, line) =>
        apply((draft) => addChatTextWording(draft, nodeId, line)),
      removeTextWording: (nodeId, line, key) =>
        apply((draft) => removeChatTextWording(draft, nodeId, line, key)),
      removeUnreferencedTexts: (contract) =>
        apply((draft) => removeUnreferencedChatTexts(draft, contract)),

      saveDraft: async (contract) => {
        const { draft, source } = get();
        if (!draft || !source) return false;
        set({ status: 'saving', error: null });
        try {
          await source.saveDraft({ ...draft, contract });
          // Edits made while saving stay dirty.
          set({ status: 'idle', dirty: get().draft !== draft });
          return true;
        } catch (error) {
          console.error('[ChatTreeEditor] save failed', error);
          set({ status: 'idle', error: 'save' });
          return false;
        }
      },
      publish: async (contract) => {
        const { draft, source } = get();
        if (!draft || !source) return null;
        const document = { ...draft, contract };
        if (validateChatTreeDocument(document, contract).length > 0) {
          set({ error: 'invalid' });
          return null;
        }
        set({ status: 'publishing', error: null });
        try {
          await source.saveDraft(document);
          const published = await source.publish(document);
          // Edits made while publishing stay in the draft, now based on the new version.
          const current = get().draft;
          const edited = current !== null && current !== draft;
          set({
            base: published,
            draft:
              current && edited
                ? { ...current, version: published.version }
                : published,
            dirty: edited,
            status: 'idle',
          });
          return published;
        } catch (error) {
          console.error('[ChatTreeEditor] publish failed', error);
          set({ status: 'idle', error: 'publish' });
          return null;
        }
      },
    };
  },
});
