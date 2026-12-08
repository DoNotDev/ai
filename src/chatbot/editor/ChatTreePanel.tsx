'use client';
// packages/features/ai/src/chatbot/editor/ChatTreePanel.tsx

/**
 * @fileoverview Tree panel of the editor
 * @description What the edit panel shows when no step is selected: the welcome step of each level
 * (none: the nearest lower level's), the fallback, the scope (what the bot does, a line per audience), the engine replies
 * the tree rewords, the problems of the whole tree, and the form adding a step.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import {
  Button,
  FieldMessage,
  Input,
  Select,
  Separator,
  Stack,
  Text,
  fieldMessageAria,
} from '@donotdev/components';
import { CHAT_AUDIENCES, CHAT_REPLIES } from '@donotdev/core';
import type { ChatNodeKind, ChatTreeDocument } from '@donotdev/core';

import { findUnreferencedChatTexts } from '../document';
import { ChatConditionEditor } from './ChatConditionEditor';
import { ChatTextEditor } from './ChatTextEditor';
import type { ChatEditorContext } from './context';
import { CHAT_EDITOR_ID_PATTERN } from './edits';
import { useChatTreeEditorStore } from './store';

const KINDS: readonly ChatNodeKind[] = [
  'message',
  'menu',
  'action',
  'prompt',
  'resolve',
  'propose',
  'generate',
];

const editor = () => useChatTreeEditorStore.getState();

/** Select value of "no fallback: the hand-over" (ids start with a letter, so it never collides). */
const NO_FALLBACK = '_handover';

/** Select value of « the level below » (a level without its own welcome step). */
const NO_WELCOME = '_below';

/** Props of {@link ChatTreePanel}. */
export interface ChatTreePanelProps {
  draft: ChatTreeDocument;
  /** Published document the draft started from (placeholders a text must keep). */
  base: ChatTreeDocument | null;
  /** Translated problems of the whole tree (no step). */
  treeIssues: readonly string[];
  ctx: ChatEditorContext;
}

/**
 * Tree problems, the welcome step of each level, the fallback, the scope lines (text and who reads each), the engine replies
 * (the framework's wording, or the tree's own) and "add a step".
 *
 * @param props - Draft, published base, tree problems, editor context
 * @returns The panel
 */
export function ChatTreePanel({
  draft,
  base,
  treeIssues,
  ctx,
}: ChatTreePanelProps) {
  const { t } = ctx;
  const id = useId();
  const [kind, setKind] = useState<ChatNodeKind>('message');
  const [idError, setIdError] = useState<string | undefined>();
  const nodeOptions = Object.entries(draft.tree.nodes)
    .filter(([, node]) => node.kind !== 'action')
    .map(([nodeId, node]) => ({
      value: nodeId,
      label: `${nodeId} · ${t(`chatbotEditor.kind.${node.kind}`)}`,
    }));

  const addNode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const value = new FormData(form).get('nodeId');
    const nodeId = typeof value === 'string' ? value.trim() : '';
    if (!CHAT_EDITOR_ID_PATTERN.test(nodeId)) {
      setIdError(t('chatbotEditor.add.invalidId'));
      return;
    }
    if (Object.hasOwn(draft.tree.nodes, nodeId)) {
      setIdError(t('chatbotEditor.add.takenId'));
      return;
    }
    setIdError(undefined);
    const added = editor().addNode(nodeId, kind, {
      action: ctx.actions[0]?.value,
      resolver: ctx.lookups[0]?.value,
      source: ctx.sources[0]?.value,
    });
    if (added) {
      form.reset();
      editor().select(nodeId);
    }
  };

  return (
    <Stack gap="medium">
      <Text level="small" variant="muted">
        {t('chatbotEditor.noSelection')}
      </Text>

      <Text as="h3" weight="semibold">
        {t('chatbotEditor.treeIssues')}
      </Text>
      {treeIssues.length === 0 ? (
        <Text level="small" variant="muted">
          {t('chatbotEditor.noIssues')}
        </Text>
      ) : (
        <Stack as="ul" gap="none">
          {treeIssues.map((issue) => (
            <Text as="li" key={issue} level="small" variant="destructive">
              {issue}
            </Text>
          ))}
        </Stack>
      )}
      {findUnreferencedChatTexts(draft, ctx.contract).length > 0 && (
        <Button
          variant="outline"
          intent="delete"
          onClick={() => editor().removeUnreferencedTexts(ctx.contract)}
        >
          {t('chatbotEditor.removeUnusedTexts')}
        </Button>
      )}

      <Separator />
      <Text as="h3" weight="semibold">
        {t('chatbotEditor.welcome.title')}
      </Text>
      <Text level="small" variant="muted">
        {t('chatbotEditor.welcome.hint')}
      </Text>
      {/* One welcome step per level; none: the level starts on the nearest lower level's. */}
      {CHAT_AUDIENCES.map((level) => (
        <Select
          key={level}
          label={t(`chatbotEntities.options.audience.${level}`)}
          value={draft.tree.welcome[level] ?? NO_WELCOME}
          options={[
            { value: NO_WELCOME, label: t('chatbotEditor.welcome.below') },
            ...nodeOptions,
          ]}
          onValueChange={(target) =>
            editor().setWelcome(level, target === NO_WELCOME ? undefined : target)
          }
        />
      ))}
      <Separator />

      {/* Where the conversation goes when it has nowhere to go; none: the hand-over. */}
      <Select
        label={t('chatbotEditor.fallback.label')}
        value={draft.tree.fallback ?? NO_FALLBACK}
        options={[
          { value: NO_FALLBACK, label: t('chatbotEditor.fallback.handover') },
          ...nodeOptions,
        ]}
        onValueChange={(target) =>
          editor().setFallback(target === NO_FALLBACK ? undefined : target)
        }
      />
      <Separator />

      <Text as="h3" weight="semibold">
        {t('chatbotEditor.scope.title')}
      </Text>
      <Text level="small" variant="muted">
        {t('chatbotEditor.scope.hint')}
      </Text>
      {(draft.tree.scope ?? []).map((line, index) => (
        <Stack
          key={`${index}:${line.key}`}
          gap="tight"
          role="group"
          aria-label={t('chatbotEditor.scope.line', { position: index + 1 })}
        >
          <ChatTextEditor
            key={line.key}
            text={line}
            label={t('chatbotEditor.scope.line', { position: index + 1 })}
            languages={ctx.languages}
            draft={draft}
            base={base}
            onCommit={(language, key, text) =>
              editor().setText(language, key, text)
            }
            t={t}
            readQuoted={ctx.readQuoted}
            languageName={ctx.languageName}
            liveParams={ctx.params}
          />
          <ChatConditionEditor
            key={`scope:${index}:${line.key}`}
            label={t('chatbotEditor.lineAudience')}
            condition={line.when}
            facts={ctx.facts}
            onChange={(when) => editor().setScopeCondition(index, when)}
            t={t}
            uiLanguage={ctx.uiLanguage}
          />
          <Button
            variant="ghost"
            intent="remove"
            onClick={() => editor().removeScopeLine(index)}
          >
            {t('chatbotEditor.scope.remove')}
          </Button>
        </Stack>
      ))}
      <Button variant="outline" intent="add" onClick={() => editor().addScopeLine()}>
        {t('chatbotEditor.scope.add')}
      </Button>

      <Separator />
      <Text as="h3" weight="semibold">
        {t('chatbotEditor.replies.title')}
      </Text>
      <Text level="small" variant="muted">
        {t('chatbotEditor.replies.hint')}
      </Text>
      {CHAT_REPLIES.map((replyId) => {
        const lines = draft.tree.replies?.[replyId];
        return (
          <Stack
            key={replyId}
            gap="tight"
            role="group"
            aria-label={t(`chatbotEditor.replies.${replyId}`)}
          >
            <Text weight="medium">{t(`chatbotEditor.replies.${replyId}`)}</Text>
            {lines ? (
              <>
                {lines.map((line) => (
                  <ChatTextEditor
                    key={line.key}
                    text={line}
                    label={t('chatbotEditor.role.text')}
                    languages={ctx.languages}
                    draft={draft}
                    base={base}
                    onCommit={(language, key, text) =>
                      editor().setText(language, key, text)
                    }
                    t={t}
                    readQuoted={ctx.readQuoted}
                    languageName={ctx.languageName}
                    liveParams={ctx.params}
                  />
                ))}
                <Button
                  variant="ghost"
                  intent="remove"
                  onClick={() => editor().removeReply(replyId)}
                >
                  {t('chatbotEditor.replies.framework')}
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                intent="add"
                onClick={() => editor().addReply(replyId)}
              >
                {t('chatbotEditor.replies.own')}
              </Button>
            )}
          </Stack>
        );
      })}
      <Separator />

      <Text as="h3" weight="semibold">
        {t('chatbotEditor.add.title')}
      </Text>
      <form onSubmit={addNode} noValidate>
        <Stack gap="tight">
          <Input
            name="nodeId"
            label={t('chatbotEditor.add.id')}
            autoComplete="off"
            {...fieldMessageAria({ id: `${id}-id`, error: idError })}
          />
          <FieldMessage id={`${id}-id`} error={idError} />
          <Select
            label={t('chatbotEditor.add.kind')}
            value={kind}
            onValueChange={(value) => {
              const next = KINDS.find((k) => k === value);
              if (next) setKind(next);
            }}
            options={KINDS.map((k) => ({
              value: k,
              label: t(`chatbotEditor.kind.${k}`),
            }))}
          />
          <Button type="submit" variant="primary" intent="add">
            {t('chatbotEditor.add.submit')}
          </Button>
        </Stack>
      </form>
    </Stack>
  );
}
