'use client';
// packages/features/ai/src/chatbot/editor/ChatTreeEditor.tsx

/**
 * @fileoverview Chat tree editor
 * @description Admin editor of a tenant's decision tree (owner decision H4,
 * 2026-11-30-chatbot-handoff): a canvas of the whole tree in a chosen language (the levels
 * each step welcomes, each step's text, each button with who sees it, validation problems on their step) and an
 * edit panel (texts per language with the placeholder guard, buttons, links, settings, steps,
 * the welcome step of each level). The bot and its host contract are `appConfig.ai.chatbot`. Edits go to a draft in
 * the editor store; "Save draft" and "Publish" are CRUD writes on the bot's entities (admins);
 * Publish stays disabled while the draft has problems. The document comes from a source: the bot's
 * CRUD rows by default, or the host's (`source`). Workshop mode (prop `workshop`, off by default):
 * one bar (legend, language, state, save, publish) and the live mind map of `ChatTreeWorkshop`
 * instead of the toolbar, canvas and panel. Client only:
 * renders nothing on the server (no hydration mismatch, no canvas on the server).
 *
 * @version 0.3.0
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
import { ChatTreeWorkshop } from './ChatTreeWorkshop';
import type { ChatEditorContext } from './context';
import { translateChatIssue } from './helpers';
import type { ChatQuotedTextReader } from './helpers';
import { useChatTreeEditorStore } from './store';
import type { ChatTreeDocumentSource } from './store';

/** Workshop mode of {@link ChatTreeEditor} (see `ChatTreeWorkshop`). */
export interface ChatTreeWorkshopOptions {
  /** Business the bot works for: the root card's greeting names it. */
  business: string;
}

/** Props of {@link ChatTreeEditor}: only what the app config cannot say. */
export interface ChatTreeEditorProps {
  /** Languages edited, first = canvas default. Default: the app's languages (i18n config). */
  languages?: readonly string[];
  /** Called with the draft after every edit (autosave, preview). */
  onChange?: (draft: ChatTreeDocument) => void;
  /** Called with the stored version after a successful publish. */
  onPublish?: (published: ChatTreeDocument) => void;
  /**
   * Workshop mode: the tree typed live with a client as a mind map (header legend with the kind
   * hotkeys, one root card greeting for `business`, Enter / Tab to add cards). Absent: the
   * regular canvas and side panel (default).
   */
  workshop?: ChatTreeWorkshopOptions;
  /**
   * Where the tree is loaded, saved ("Save draft") and published ("Publish"). Default: the app
   * bot's CRUD storage (`appConfig.ai.chatbot`, `chatbotDocumentSource`). A host keeping its trees
   * elsewhere (one per client) passes its own. Keep the object stable (a new one reloads the
   * editor).
   */
  source?: ChatTreeDocumentSource;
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
  workshop,
  source,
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
    void editor().load(bot, source);
  }, [bot, source]);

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
    sources: (contract.sources ?? []).map((s) => ({ value: s.name, label: labelOf(s) })),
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

  const versionLabel =
    base && base.version > 0
      ? t('chatbotEditor.version', { version: base.version })
      : t('chatbotEditor.unpublished');
  const stateLabel =
    issues.length > 0
      ? t('chatbotEditor.publishBlocked', { count: issues.length })
      : dirty
        ? t('chatbotEditor.unsaved')
        : t('chatbotEditor.noIssues');
  const stateVariant = issues.length > 0 ? 'destructive' : 'muted';
  const saveButton = (
    <Button
      variant="outline"
      intent="save"
      disabled={!dirty || busy}
      loading={status === 'saving'}
      onClick={() => void editor().saveDraft(contract)}
    >
      {t('chatbotEditor.save')}
    </Button>
  );
  const publishButton = (
    <Button
      variant="primary"
      intent="publish"
      disabled={issues.length > 0 || busy}
      loading={status === 'publishing'}
      onClick={() => void publish()}
    >
      {t('chatbotEditor.publish')}
    </Button>
  );
  const languageOptions = languages.map((code) => ({
    value: code,
    label: languageName(code),
  }));

  return (
    <Stack gap="tight" style={workshop ? undefined : rootStyle}>
      {!workshop && (
        <Stack direction="row" gap="medium" align="end" wrap="wrap">
          <Select
            label={t('chatbotEditor.language')}
            value={language}
            onValueChange={(code) => editor().setLanguage(code)}
            options={languageOptions}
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
              {versionLabel}
            </Text>
            <Text level="small" variant={stateVariant} aria-live="polite">
              {stateLabel}
            </Text>
          </Stack>
          {saveButton}
          {publishButton}
        </Stack>
      )}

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

      {workshop ? (
        <ChatTreeWorkshop
          draft={draft}
          language={language}
          business={workshop.business}
          ctx={ctx}
          rtl={rtl}
          actions={
            <>
              {languages.length > 1 && (
                <Stack
                  role="group"
                  aria-label={t('chatbotEditor.language')}
                  width="fit"
                >
                  <Select
                    value={language}
                    onValueChange={(code) => editor().setLanguage(code)}
                    options={languageOptions}
                  />
                </Stack>
              )}
              {/* Neutral states only in front of the client: what is left lives in "To finish". */}
              <Text level="small" variant="muted" aria-live="polite">
                {`${versionLabel} · ${
                  dirty
                    ? t('chatbotEditor.unsaved')
                    : t('chatbotEditor.workshop.saved')
                }`}
              </Text>
              <Button
                variant="outline"
                intent="save"
                display="compact"
                aria-label={t('chatbotEditor.save')}
                tooltip={t('chatbotEditor.save')}
                disabled={!dirty || busy}
                loading={status === 'saving'}
                onClick={() => void editor().saveDraft(contract)}
              />
              <Button
                variant="primary"
                intent="publish"
                tooltip={
                  issues.length > 0
                    ? t('chatbotEditor.publishBlocked', { count: issues.length })
                    : undefined
                }
                disabled={issues.length > 0 || busy}
                loading={status === 'publishing'}
                onClick={() => void publish()}
              >
                {t('chatbotEditor.publish')}
              </Button>
            </>
          }
        />
      ) : (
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
              <ChatTreePanel
                draft={draft}
                base={base}
                treeIssues={treeIssues}
                ctx={ctx}
              />
            )}
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}

/**
 * Visual editor of the app's bot (`appConfig.ai.chatbot`: its `bot` and `contract`), for an
 * admin page (`ChatbotEditorTemplate` of `@donotdev/templates` renders it). Loads the draft
 * (else the published version, else an empty tree: the database is the only source of the tree) through the CRUD layer; edits stay in a draft until "Save draft";
 * "Publish" saves and publishes a new version, and is disabled while the draft has problems
 * (`validateChatTreeDocument`: tree checks against the contract, each audience cut, missing
 * texts). Publishing writes one release row per used audience x language, then the version row.
 * One editor per page (its state is the `useChatTreeEditorStore` singleton). Give it a height (it
 * fills its parent, at least 70% of the viewport; the side panel scrolls inside it). The canvas
 * opens on the lowest level's welcome step at full size. Without the config entry it says so. Client only.
 * With `workshop` (off by default) it shows the workshop mind map instead of the canvas and panel
 * (`ChatTreeWorkshop`: one bar with the kinds legend (hotkeys 1-4), language, state, save and
 * publish; Enter / Tab to add cards, live typing, left-to-right layout, "to finish" list), on the
 * same draft: turn it off to finish the details in the panel. `source` loads, saves and
 * publishes the document elsewhere than the bot's rows (a host with one tree per client).
 *
 * @example
 * ```tsx
 * import { ChatTreeEditor } from '@donotdev/ai/chatbot/editor';
 *
 * <ChatTreeEditor languages={['fr', 'en']} />
 * <ChatTreeEditor languages={['fr']} workshop={{ business: 'Acme' }} source={clientTreeSource} />
 * ```
 *
 * @param props - Languages, callbacks, workshop mode, document source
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
