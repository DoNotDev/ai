// packages/features/ai/src/chatbot/editor/store.ts

/**
 * @fileoverview Chat tree editor store
 * @description The editor's state (Zustand, `createDoNotDevStore`): the base document (published
 * version; none before the first publish), the draft being edited, selection, language,
 * save/publish status. Edits are the pure functions of `edits.ts` applied to the draft; storage
 * is the bot's CRUD calls (`../storage`: draft row, release rows then version row). One editor
 * per page (singleton store).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { createDoNotDevStore } from '@donotdev/core';
import type {
  ChatCondition,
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
  addChatChoice,
  addChatNode,
  addChatRoot,
  moveChatChoice,
  moveChatRoot,
  removeChatChoice,
  removeChatNode,
  removeChatRoot,
  removeUnreferencedChatTexts,
  setChatChoice,
  setChatNode,
  setChatRootCondition,
  setChatText,
  setChatTextCondition,
} from './edits';
import type { ChatNodeDefaults } from './edits';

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

  /**
   * Loads the bot's draft (else the published version, else an empty document,
   * `createEmptyChatTreeDocument`) through the CRUD layer; the base is the published version
   * (null when none).
   */
  load(bot: string): Promise<void>;
  /** Starts editing a document already in hand (tests, previews). */
  open(base: ChatTreeDocument | null, draft: ChatTreeDocument): void;
  select(nodeId: string | null): void;
  setLanguage(language: string): void;
  clearError(): void;

  /** Sets a text; returns the placeholders it would drop (then nothing changes). */
  setText(language: string, key: string, text: string): string[];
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
  addRoot(nodeId: string): boolean;
  removeRoot(index: number): boolean;
  moveRoot(index: number, offset: -1 | 1): boolean;
  setRootCondition(index: number, when: ChatCondition | null): boolean;
  /** Sets who sees one line of a node (`null` = everyone). */
  setTextCondition(
    nodeId: string,
    line: number,
    when: ChatCondition | null
  ): boolean;
  /** Removes the texts no step uses and no lookup of `contract` declares (`unreferencedText`). */
  removeUnreferencedTexts(contract: ChatHostContract): boolean;

  /** Saves the draft, with the host contract written into it (CRUD: the bot's draft row). */
  saveDraft(contract: ChatHostContract): Promise<boolean>;
  /**
   * Publishes the draft (the host contract written into it, saved first) when it has no problem
   * (`validateChatTreeDocument` against the contract, role x tier cuts included): version N =
   * latest + 1, one release row per role x tier x language, then the version row
   * (`publishChatDocument`); the published version becomes base and draft. Returns it, or null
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
    /** Applies a pure edit to the draft; an invalid edit is logged and flagged, never thrown. */
    const apply = (
      edit: (draft: ChatTreeDocument) => ChatTreeDocument
    ): boolean => {
      const { draft } = get();
      if (!draft) return false;
      try {
        const next = edit(draft);
        if (next !== draft) set({ draft: next, dirty: true });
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

      load: async (bot) => {
        set({ status: 'loading', error: null });
        try {
          const [published, draft] = await Promise.all([
            loadPublishedChatDocument(bot),
            loadChatDraft(bot),
          ]);
          const base = published;
          const start = draft ?? base ?? createEmptyChatTreeDocument(bot);
          set({
            base,
            draft: start,
            dirty: false,
            selectedNodeId: null,
            status: 'idle',
          });
        } catch (error) {
          console.error('[ChatTreeEditor] load failed', error);
          set({ status: 'idle', error: 'load' });
        }
      },
      open: (base, draft) =>
        set({
          base,
          draft,
          dirty: false,
          selectedNodeId: null,
          status: 'idle',
          error: null,
        }),
      select: (selectedNodeId) => set({ selectedNodeId }),
      setLanguage: (language) => set({ language }),
      clearError: () => set({ error: null }),

      setText: (language, key, text) => {
        let dropped: string[] = [];
        apply((draft) => {
          const result = setChatText(draft, get().base, language, key, text);
          dropped = result.dropped;
          return result.document;
        });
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
      addRoot: (nodeId) => apply((draft) => addChatRoot(draft, nodeId)),
      removeRoot: (index) => apply((draft) => removeChatRoot(draft, index)),
      moveRoot: (index, offset) =>
        apply((draft) => moveChatRoot(draft, index, offset)),
      setRootCondition: (index, when) =>
        apply((draft) => setChatRootCondition(draft, index, when)),
      setTextCondition: (nodeId, line, when) =>
        apply((draft) => setChatTextCondition(draft, nodeId, line, when)),
      removeUnreferencedTexts: (contract) =>
        apply((draft) => removeUnreferencedChatTexts(draft, contract)),

      saveDraft: async (contract) => {
        const { draft } = get();
        if (!draft) return false;
        set({ status: 'saving', error: null });
        try {
          await saveChatDraft({ ...draft, contract });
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
        const { draft } = get();
        if (!draft) return null;
        const document = { ...draft, contract };
        if (validateChatTreeDocument(document, contract).length > 0) {
          set({ error: 'invalid' });
          return null;
        }
        set({ status: 'publishing', error: null });
        try {
          await saveChatDraft(document);
          const published = await publishChatDocument(document);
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
