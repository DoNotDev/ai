'use client';
// packages/features/ai/src/chatbot/editor/ChatTreeEditor.tsx

/**
 * @fileoverview Chat tree editor
 * @description Admin editor of a tenant's decision tree (owner decision H4,
 * 2026-11-30-chatbot-handoff): a canvas of the whole tree in a chosen language (start points,
 * each step's text, each button with who sees it, validation problems on their step) and an
 * edit panel (texts per language with the placeholder guard, buttons, links, settings, steps,
 * start points). The bot and its host contract are `appConfig.ai.chatbot`. Edits go to a draft in
 * the editor store; "Save draft" and "Publish" are CRUD writes on the bot's entities (admins);
 * Publish stays disabled while the draft has problems. Client only: renders nothing on the server
 * (no hydration mismatch, no canvas on the server).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import '@xyflow/react/dist/base.css';

import { useEffect, useSyncExternalStore } from 'react';
import { ReactFlowProvider } from '@xyflow/react';

import {
  Alert,
  Button,
  Select,
  Spinner,
  Stack,
  Text,
} from '@donotdev/components';
import type {
  ChatContractName,
  ChatHostContract,
  ChatTreeDocument,
} from '@donotdev/core';
import {
  getSupportedLanguages,
  useAIConfig,
  useLanguageStore,
  useTranslation,
} from '@donotdev/core';

import { ChatbotNotConfigured } from '../admin/ChatbotNotConfigured';
import { EMPTY_CHAT_CONTRACT } from '../contract';
import { validateChatTreeDocument } from '../document';
import { getBuiltinChatFacts } from './conditions';
import type { ChatEditorTranslate } from './conditions';
import { ChatNodePanel } from './ChatNodePanel';
import { ChatTreeCanvas } from './ChatTreeCanvas';
import { ChatTreePanel } from './ChatTreePanel';
import type { ChatEditorContext } from './context';
import { translateChatIssue } from './helpers';
import type { ChatQuotedTextReader } from './helpers';
import { useChatTreeEditorStore } from './store';

/** Props of {@link ChatTreeEditor}: only what the app config cannot say. */
export interface ChatTreeEditorProps {
  /** Languages edited, first = canvas default. Default: the app's languages (i18n config). */
  languages?: readonly string[];
  /** Called with the draft after every edit (autosave, preview). */
  onChange?: (draft: ChatTreeDocument) => void;
  /** Called with the stored version after a successful publish. */
  onPublish?: (published: ChatTreeDocument) => void;
}

/** What the editor body needs from the config. */
interface ChatTreeEditorBodyProps extends ChatTreeEditorProps {
  bot: string;
  contract: ChatHostContract;
  languages: readonly string[];
}

// Client-only rendering (React Flow measures the DOM): nothing on the server, same on hydration.
const subscribeNever = () => () => {};
const onClient = () => true;
const onServer = () => false;

const rootStyle = { blockSize: '100%', minBlockSize: '70dvh' } as const;
// blockSize 0: the side panel's content never sizes the row (it scrolls inside); the row
// fills the rest of the editor, at least 60% of the viewport.
const bodyStyle = {
  flex: '1 1 auto',
  blockSize: 0,
  minBlockSize: '60dvh',
} as const;
const canvasStyle = {
  flex: '1 1 auto',
  minInlineSize: 0,
  minBlockSize: '50dvh',
} as const;
const panelStyle = {
  inlineSize: 'var(--panel-width-xl)',
  maxInlineSize: '100%',
  overflowY: 'auto',
  paddingInline: 'var(--gap-md)',
  borderInlineStart: 'var(--border-hairline) solid var(--border)',
} as const;

const editor = () => useChatTreeEditorStore.getState();

function ChatTreeEditorBody({
  bot,
  contract,
  languages,
  onChange,
  onPublish,
}: ChatTreeEditorBodyProps) {
  const { t: rawT, i18n, language: uiLanguage } = useTranslation('ai');
  const t: ChatEditorTranslate = (key, options) => rawT(key, options);
  const rtl = useLanguageStore((s) => s.isRTL);
  const draft = useChatTreeEditorStore((s) => s.draft);
  const base = useChatTreeEditorStore((s) => s.base);
  const dirty = useChatTreeEditorStore((s) => s.dirty);
  const status = useChatTreeEditorStore((s) => s.status);
  const error = useChatTreeEditorStore((s) => s.error);
  const selectedNodeId = useChatTreeEditorStore((s) => s.selectedNodeId);
  const storedLanguage = useChatTreeEditorStore((s) => s.language);
  const language = languages.includes(storedLanguage)
    ? storedLanguage
    : (languages[0] ?? '');

  useEffect(() => {
    void editor().load(bot);
  }, [bot]);

  useEffect(() => {
    if (!onChange) return undefined;
    return useChatTreeEditorStore.subscribe((state, previous) => {
      if (state.draft && state.draft !== previous.draft && state.dirty)
        onChange(state.draft);
    });
  }, [onChange]);

  if (!draft) {
    return error ? (
      <Alert variant="error" title={t('chatbotEditor.error.load')} />
    ) : (
      <Stack align="center" justify="center" style={rootStyle}>
        <Spinner />
        <Text variant="muted">{t('chatbotEditor.loading')}</Text>
      </Stack>
    );
  }

  const readQuoted: ChatQuotedTextReader = (lang, namespace, key) => {
    const value: unknown = i18n?.getResource(lang, namespace, key);
    return typeof value === 'string' ? value : undefined;
  };
  /** A contract entry's label (`ns:key`, translated), else its name. */
  const labelOf = (entry: ChatContractName) =>
    entry.label ? rawT(entry.label) : entry.name;
  const names = new Intl.DisplayNames([uiLanguage], { type: 'language' });
  const languageName = (code: string) => names.of(code) ?? code;
  const ctx: ChatEditorContext = {
    languages,
    t,
    uiLanguage,
    readQuoted,
    languageName,
    facts: [
      ...contract.facts.map((fact) => ({
        name: fact.name,
        type: fact.type,
        label: labelOf(fact),
      })),
      ...getBuiltinChatFacts(Object.keys(draft.tree.nodes), t),
    ],
    actions: contract.actions.map((a) => ({ value: a.name, label: labelOf(a) })),
    lookups: contract.lookups.map((l) => ({ value: l.name, label: labelOf(l) })),
    params: contract.params.map((p) => ({ name: p.name, label: labelOf(p) })),
    contract,
  };

  const issues = validateChatTreeDocument(draft, contract);
  const issuesByNode: Record<string, string[]> = {};
  const treeIssues: string[] = [];
  for (const issue of issues) {
    const text = translateChatIssue(issue, t, languageName);
    if (issue.nodeId) (issuesByNode[issue.nodeId] ??= []).push(text);
    else treeIssues.push(text);
  }
  const selectedNode = selectedNodeId
    ? draft.tree.nodes[selectedNodeId]
    : undefined;
  const busy = status !== 'idle';

  const publish = async () => {
    const published = await editor().publish(contract);
    if (published) onPublish?.(published);
  };

  return (
    <Stack gap="tight" style={rootStyle}>
      <Stack direction="row" gap="medium" align="end" wrap="wrap">
        <Select
          label={t('chatbotEditor.language')}
          value={language}
          onValueChange={(code) => editor().setLanguage(code)}
          options={languages.map((code) => ({
            value: code,
            label: languageName(code),
          }))}
        />
        <Select
          label={t('chatbotEditor.selectNode')}
          value={selectedNodeId ?? undefined}
          placeholder={t('chatbotEditor.chooseTarget')}
          onValueChange={(nodeId) => editor().select(nodeId)}
          options={Object.entries(draft.tree.nodes).map(([id, node]) => ({
            value: id,
            label: `${id} · ${t(`chatbotEditor.kind.${node.kind}`)}`,
          }))}
        />
        <Stack gap="none">
          <Text level="small" weight="medium">
            {base && base.version > 0
              ? t('chatbotEditor.version', { version: base.version })
              : t('chatbotEditor.unpublished')}
          </Text>
          <Text
            level="small"
            variant={issues.length > 0 ? 'destructive' : 'muted'}
            aria-live="polite"
          >
            {issues.length > 0
              ? t('chatbotEditor.publishBlocked', { count: issues.length })
              : dirty
                ? t('chatbotEditor.unsaved')
                : t('chatbotEditor.noIssues')}
          </Text>
        </Stack>
        <Button
          variant="outline"
          intent="save"
          disabled={!dirty || busy}
          loading={status === 'saving'}
          onClick={() => void editor().saveDraft(contract)}
        >
          {t('chatbotEditor.save')}
        </Button>
        <Button
          variant="primary"
          intent="publish"
          disabled={issues.length > 0 || busy}
          loading={status === 'publishing'}
          onClick={() => void publish()}
        >
          {t('chatbotEditor.publish')}
        </Button>
      </Stack>

      {error && (
        <Stack direction="row" gap="tight" align="center">
          <Alert variant="error" title={t(`chatbotEditor.error.${error}`)} />
          <Button
            variant="ghost"
            intent="cancel"
            onClick={() => editor().clearError()}
          >
            {t('chatbotEditor.error.dismiss')}
          </Button>
        </Stack>
      )}

      <Stack direction="row" gap="none" style={bodyStyle}>
        <Stack style={canvasStyle}>
          <ChatTreeCanvas
            draft={draft}
            language={language}
            selectedNodeId={selectedNodeId}
            onSelect={(nodeId) => editor().select(nodeId)}
            issuesByNode={issuesByNode}
            facts={ctx.facts}
            t={t}
            uiLanguage={uiLanguage}
            readQuoted={readQuoted}
            rtl={rtl}
          />
        </Stack>
        <Stack
          as="aside"
          aria-label={t('chatbotEditor.panel')}
          style={panelStyle}
        >
          {selectedNode && selectedNodeId ? (
            <>
              <Button
                variant="ghost"
                intent="cancel"
                onClick={() => editor().select(null)}
              >
                {t('chatbotEditor.closePanel')}
              </Button>
              <ChatNodePanel
                key={selectedNodeId}
                nodeId={selectedNodeId}
                node={selectedNode}
                draft={draft}
                base={base}
                ctx={ctx}
              />
            </>
          ) : (
            <ChatTreePanel draft={draft} treeIssues={treeIssues} ctx={ctx} />
          )}
        </Stack>
      </Stack>
    </Stack>
  );
}

/**
 * Visual editor of the app's bot (`appConfig.ai.chatbot`: its `bot` and `contract`), for an
 * admin page (`ChatbotEditorTemplate` of `@donotdev/templates` renders it). Loads the draft
 * (else the published version, else an empty tree: the database is the only source of the tree) through the CRUD layer; edits stay in a draft until "Save draft";
 * "Publish" saves and publishes a new version, and is disabled while the draft has problems
 * (`validateChatTreeDocument`: tree checks against the contract, each role x tier cut, missing
 * texts). Publishing writes one release row per role x tier x language, then the version row.
 * One editor per page (its state is the `useChatTreeEditorStore` singleton). Give it a height (it
 * fills its parent, at least 70% of the viewport; the side panel scrolls inside it). The canvas
 * opens on the first start point at full size. Without the config entry it says so. Client only.
 *
 * @example
 * ```tsx
 * import { ChatTreeEditor } from '@donotdev/ai/chatbot/editor';
 *
 * <ChatTreeEditor languages={['fr', 'en']} />
 * ```
 *
 * @param props - Languages, callbacks
 * @returns The editor (nothing during the server render)
 */
export function ChatTreeEditor(props: ChatTreeEditorProps) {
  const client = useSyncExternalStore(subscribeNever, onClient, onServer);
  const config = useAIConfig()?.chatbot;
  if (!client) return null;
  if (!config) return <ChatbotNotConfigured />;
  const languages =
    props.languages ?? getSupportedLanguages().map((language) => language.id);
  return (
    <ReactFlowProvider>
      <ChatTreeEditorBody
        {...props}
        bot={config.bot}
        contract={config.contract ?? EMPTY_CHAT_CONTRACT}
        languages={languages}
      />
    </ReactFlowProvider>
  );
}
