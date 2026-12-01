'use client';
// packages/features/ai/src/chatbot/editor/ChatTreePanel.tsx

/**
 * @fileoverview Tree panel of the editor
 * @description What the edit panel shows when no step is selected: the start points (order, who
 * they apply to, removal), the problems of the whole tree, and the form adding a step.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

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
import type { ChatNodeKind, ChatTreeDocument } from '@donotdev/core';

import { findUnreferencedChatTexts } from '../document';
import { ChatConditionEditor } from './ChatConditionEditor';
import type { ChatEditorContext } from './context';
import { CHAT_EDITOR_ID_PATTERN } from './edits';
import { useChatTreeEditorStore } from './store';

const KINDS: readonly ChatNodeKind[] = [
  'message',
  'menu',
  'action',
  'ask',
  'prompt',
  'resolve',
];

const editor = () => useChatTreeEditorStore.getState();

/** Props of {@link ChatTreePanel}. */
export interface ChatTreePanelProps {
  draft: ChatTreeDocument;
  /** Translated problems of the whole tree (no step). */
  treeIssues: readonly string[];
  ctx: ChatEditorContext;
}

/**
 * Start points, tree problems and "add a step".
 *
 * @param props - Draft, tree problems, editor context
 * @returns The panel
 */
export function ChatTreePanel({ draft, treeIssues, ctx }: ChatTreePanelProps) {
  const { t } = ctx;
  const id = useId();
  const [kind, setKind] = useState<ChatNodeKind>('message');
  const [idError, setIdError] = useState<string | undefined>();
  const roots = draft.tree.roots;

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
        {t('chatbotEditor.roots.title')}
      </Text>
      <Text level="small" variant="muted">
        {t('chatbotEditor.roots.hint')}
      </Text>
      {roots.map((root, index) => (
        <Stack
          key={`${index}:${root.node}`}
          gap="tight"
          role="group"
          aria-label={t('chatbotEditor.roots.position', {
            position: index + 1,
          })}
        >
          <Text weight="medium">
            {t('chatbotEditor.roots.position', { position: index + 1 })} ·{' '}
            {root.node}
          </Text>
          <ChatConditionEditor
            key={`${index}:${root.node}:${roots.length}`}
            label={t('chatbotEditor.roots.audience')}
            condition={root.when}
            facts={ctx.facts}
            onChange={(when) => editor().setRootCondition(index, when)}
            t={t}
            uiLanguage={ctx.uiLanguage}
          />
          <Stack direction="row" gap="tight" wrap="wrap">
            <Button
              variant="outline"
              display="compact"
              icon={ArrowUp}
              disabled={index === 0}
              aria-label={t('chatbotEditor.roots.moveUp')}
              tooltip={t('chatbotEditor.roots.moveUp')}
              onClick={() => editor().moveRoot(index, -1)}
            />
            <Button
              variant="outline"
              display="compact"
              icon={ArrowDown}
              disabled={index === roots.length - 1}
              aria-label={t('chatbotEditor.roots.moveDown')}
              tooltip={t('chatbotEditor.roots.moveDown')}
              onClick={() => editor().moveRoot(index, 1)}
            />
            <Button
              variant="ghost"
              intent="remove"
              onClick={() => editor().removeRoot(index)}
            >
              {t('chatbotEditor.roots.remove')}
            </Button>
          </Stack>
          <Separator />
        </Stack>
      ))}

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
