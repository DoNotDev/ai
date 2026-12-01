'use client';
// packages/features/ai/src/chatbot/editor/ChatNodePanel.tsx

/**
 * @fileoverview Edit panel of one step
 * @description Everything of the selected step: its texts in every language, its links (next,
 * on error), its settings per kind (action, lookup and level, answer key and length, "waits for
 * typing"), its buttons (label, meaning, target, who sees it, order, add, remove), start point,
 * removal (refused while referenced, or with the references cleared). Edits go to the editor
 * store's draft.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

import {
  Alert,
  Button,
  Input,
  Select,
  Separator,
  Stack,
  Switch,
  Text,
} from '@donotdev/components';
import type { ChatNode, ChatTreeDocument } from '@donotdev/core';

import { getNodeTextUses } from '../document';
import type { ChatTextUse } from '../document';
import { ChatConditionEditor } from './ChatConditionEditor';
import { ChatTextEditor } from './ChatTextEditor';
import type { ChatEditorContext } from './context';
import { findNodeReferences } from './edits';
import type { ChatNodeReference } from './edits';
import { useChatTreeEditorStore } from './store';

/** Select value of "no next step" (ids start with a letter, so it never collides). */
const NO_TARGET = '_none';

const editor = () => useChatTreeEditorStore.getState();

/** Translated label of a text's role in its node. */
function roleLabel(use: ChatTextUse, ctx: ChatEditorContext): string {
  const [role = 'text', ...rest] = use.role.split(':');
  return ctx.t(`chatbotEditor.role.${role}`, { name: rest.join(' · ') });
}

/** Translated description of one reference. */
function referenceLabel(
  ref: ChatNodeReference,
  ctx: ChatEditorContext
): string {
  switch (ref.kind) {
    case 'root':
      return ctx.t('chatbotEditor.references.root', {
        position: ref.index + 1,
      });
    case 'node':
      return ctx.t('chatbotEditor.references.node', { node: ref.nodeId });
    case 'intent':
      return ctx.t('chatbotEditor.references.intent', { id: ref.intentId });
    case 'freeText':
      return ctx.t('chatbotEditor.references.freeText');
  }
}

/** Props of {@link ChatNodePanel}. */
export interface ChatNodePanelProps {
  nodeId: string;
  node: ChatNode;
  draft: ChatTreeDocument;
  base: ChatTreeDocument | null;
  ctx: ChatEditorContext;
}

/**
 * Edit panel of the selected step.
 *
 * @param props - Step, draft, editor context
 * @returns The panel
 */
export function ChatNodePanel({
  nodeId,
  node,
  draft,
  base,
  ctx,
}: ChatNodePanelProps) {
  const { t } = ctx;
  const [confirmRemove, setConfirmRemove] = useState(false);
  const tree = draft.tree;
  const targets = Object.entries(tree.nodes).map(([id, target]) => ({
    value: id,
    label: `${id} · ${t(`chatbotEditor.kind.${target.kind}`)}`,
  }));
  const optionalTargets = [
    { value: NO_TARGET, label: t('chatbotEditor.noNext') },
    ...targets,
  ];
  const references = findNodeReferences(tree, nodeId).filter(
    (ref) => !(ref.kind === 'node' && ref.nodeId === nodeId)
  );
  const rootIndexes = tree.roots.flatMap((root, index) =>
    root.node === nodeId ? [index] : []
  );
  const set = (next: ChatNode) => editor().setNode(nodeId, next);

  const textEditor = (use: ChatTextUse, label: string) => (
    <ChatTextEditor
      key={`${use.role}:${use.line ?? ''}:${use.text.key}`}
      text={use.text}
      label={label}
      languages={ctx.languages}
      draft={draft}
      base={base}
      onCommit={(language, key, text) => editor().setText(language, key, text)}
      t={t}
      readQuoted={ctx.readQuoted}
      languageName={ctx.languageName}
      liveParams={ctx.params}
    />
  );

  /** A node line: its text, then who sees it (the engine leaves it out for the others). */
  const lineEditor = (use: ChatTextUse, line: number) => (
    <Stack key={`line:${line}:${use.text.key}`} gap="tight">
      {textEditor(use, roleLabel(use, ctx))}
      <ChatConditionEditor
        key={`${nodeId}:line:${line}`}
        label={t('chatbotEditor.lineAudience')}
        condition={use.text.when}
        facts={ctx.facts}
        onChange={(when) => editor().setTextCondition(nodeId, line, when)}
        t={t}
        uiLanguage={ctx.uiLanguage}
      />
    </Stack>
  );

  const nextSelect = (
    label: string,
    value: string | undefined,
    required: boolean,
    onPick: (target: string | undefined) => void
  ) => (
    <Select
      label={label}
      required={required}
      value={value ? value : required ? undefined : NO_TARGET}
      placeholder={t('chatbotEditor.chooseTarget')}
      options={required ? targets : optionalTargets}
      onValueChange={(target) =>
        onPick(target === NO_TARGET ? undefined : target)
      }
    />
  );

  const settings = () => {
    switch (node.kind) {
      case 'message':
        return (
          <>
            {nextSelect(
              t('chatbotEditor.node.next'),
              node.next,
              false,
              (next) => set({ ...node, next })
            )}
            <Switch
              checked={node.awaitsTyping === true}
              onCheckedChange={(checked) =>
                set({ ...node, awaitsTyping: checked || undefined })
              }
              label={t('chatbotEditor.awaitsTyping')}
            />
          </>
        );
      case 'action':
        return (
          <>
            <Select
              label={t('chatbotEditor.node.action')}
              required
              value={node.action || undefined}
              placeholder={t('chatbotEditor.chooseAction')}
              options={[...ctx.actions]}
              onValueChange={(action) => set({ ...node, action })}
            />
            {nextSelect(
              t('chatbotEditor.node.next'),
              node.next,
              false,
              (next) => set({ ...node, next })
            )}
          </>
        );
      case 'ask':
        return nextSelect(
          t('chatbotEditor.node.next'),
          node.next,
          true,
          (next) => set({ ...node, next: next ?? '' })
        );
      case 'prompt':
        return (
          <>
            <Input
              key={`answer:${nodeId}`}
              label={t('chatbotEditor.node.answer')}
              defaultValue={node.answer}
              onBlur={(event) =>
                set({ ...node, answer: event.currentTarget.value.trim() })
              }
            />
            <Input
              key={`max:${nodeId}`}
              type="number"
              min={1}
              label={t('chatbotEditor.node.maxLength')}
              defaultValue={String(node.maxLength)}
              onBlur={(event) =>
                set({ ...node, maxLength: Number(event.currentTarget.value) })
              }
            />
            {nextSelect(t('chatbotEditor.node.next'), node.next, true, (next) =>
              set({ ...node, next: next ?? '' })
            )}
          </>
        );
      case 'resolve':
        return (
          <>
            <Select
              label={t('chatbotEditor.node.resolver')}
              required
              value={node.resolver || undefined}
              placeholder={t('chatbotEditor.chooseResolver')}
              options={[...ctx.lookups]}
              onValueChange={(resolver) => set({ ...node, resolver })}
            />
            <Select
              label={t('chatbotEditor.node.level')}
              value={node.level}
              options={(['L1', 'L2', 'L3'] as const).map((level) => ({
                value: level,
                label: t(`chatbotEditor.level.${level}`),
              }))}
              onValueChange={(level) => {
                if (level === 'L1' || level === 'L2' || level === 'L3')
                  set({ ...node, level });
              }}
            />
            {nextSelect(
              t('chatbotEditor.node.next'),
              node.next,
              false,
              (next) => set({ ...node, next })
            )}
            {nextSelect(
              t('chatbotEditor.node.onError'),
              node.onError,
              true,
              (onError) => set({ ...node, onError: onError ?? '' })
            )}
          </>
        );
      case 'menu':
        return null;
    }
  };

  const uses = getNodeTextUses(nodeId, node);

  return (
    <Stack gap="medium">
      <Stack gap="none">
        <Text as="h3" level="h4">
          {nodeId}
        </Text>
        <Text variant="muted">{t(`chatbotEditor.kind.${node.kind}`)}</Text>
      </Stack>

      {rootIndexes.length > 0 ? (
        <Text level="small">
          {rootIndexes
            .map((index) =>
              t('chatbotEditor.roots.position', { position: index + 1 })
            )
            .join(' · ')}
        </Text>
      ) : (
        <Button variant="outline" onClick={() => editor().addRoot(nodeId)}>
          {t('chatbotEditor.roots.add')}
        </Button>
      )}

      <Separator />
      <Text as="h4" weight="semibold">
        {t('chatbotEditor.node.texts')}
      </Text>
      {uses
        .filter((use) => use.choiceId === undefined)
        .map((use) =>
          use.line === undefined
            ? textEditor(use, roleLabel(use, ctx))
            : lineEditor(use, use.line)
        )}
      {uses.length === 0 && (
        <Text level="small" variant="muted">
          {t('chatbotEditor.node.noTexts')}
        </Text>
      )}

      {node.kind !== 'menu' && (
        <>
          <Separator />
          <Text as="h4" weight="semibold">
            {t('chatbotEditor.node.settings')}
          </Text>
          {settings()}
        </>
      )}

      {node.kind === 'menu' && (
        <>
          <Separator />
          <Text as="h4" weight="semibold">
            {t('chatbotEditor.choices.title')}
          </Text>
          {node.choices.map((choice, index) => (
            <Stack
              key={choice.id}
              gap="tight"
              role="group"
              aria-label={t('chatbotEditor.choices.item', { id: choice.id })}
            >
              <Text weight="medium">
                {t('chatbotEditor.choices.item', { id: choice.id })}
              </Text>
              {uses
                .filter((use) => use.choiceId === choice.id)
                .map((use) => textEditor(use, roleLabel(use, ctx)))}
              {nextSelect(
                t('chatbotEditor.choices.target'),
                choice.next,
                true,
                (next) =>
                  editor().setChoice(nodeId, choice.id, { next: next ?? '' })
              )}
              <ChatConditionEditor
                key={`${nodeId}:${choice.id}`}
                label={t('chatbotEditor.choices.audience')}
                condition={choice.when}
                facts={ctx.facts}
                onChange={(when) =>
                  editor().setChoice(nodeId, choice.id, { when })
                }
                t={t}
                uiLanguage={ctx.uiLanguage}
              />
              <Stack direction="row" gap="tight" wrap="wrap">
                <Button
                  variant="outline"
                  display="compact"
                  icon={ArrowUp}
                  disabled={index === 0}
                  aria-label={t('chatbotEditor.choices.moveUp')}
                  tooltip={t('chatbotEditor.choices.moveUp')}
                  onClick={() => editor().moveChoice(nodeId, choice.id, -1)}
                />
                <Button
                  variant="outline"
                  display="compact"
                  icon={ArrowDown}
                  disabled={index === node.choices.length - 1}
                  aria-label={t('chatbotEditor.choices.moveDown')}
                  tooltip={t('chatbotEditor.choices.moveDown')}
                  onClick={() => editor().moveChoice(nodeId, choice.id, 1)}
                />
                <Button
                  variant="ghost"
                  intent="remove"
                  onClick={() => editor().removeChoice(nodeId, choice.id)}
                >
                  {t('chatbotEditor.choices.remove')}
                </Button>
              </Stack>
              <Separator />
            </Stack>
          ))}
          <Button
            variant="outline"
            intent="add"
            onClick={() => editor().addChoice(nodeId)}
          >
            {t('chatbotEditor.choices.add')}
          </Button>
        </>
      )}

      <Separator />
      {confirmRemove ? (
        <Alert
          variant="warning"
          title={t('chatbotEditor.node.removeReferenced')}
          description={
            <Stack gap="tight">
              <Stack as="ul" gap="none">
                {references.map((ref, index) => (
                  <Text as="li" key={index}>
                    {referenceLabel(ref, ctx)}
                  </Text>
                ))}
              </Stack>
              <Stack direction="row" gap="tight" wrap="wrap">
                <Button
                  variant="destructive"
                  intent="delete"
                  onClick={() => editor().removeNode(nodeId, true)}
                >
                  {t('chatbotEditor.node.removeAndClear')}
                </Button>
                <Button
                  variant="ghost"
                  intent="cancel"
                  onClick={() => setConfirmRemove(false)}
                >
                  {t('chatbotEditor.node.cancel')}
                </Button>
              </Stack>
            </Stack>
          }
        />
      ) : (
        <Button
          variant="destructive"
          intent="delete"
          onClick={() =>
            references.length > 0
              ? setConfirmRemove(true)
              : editor().removeNode(nodeId)
          }
        >
          {t('chatbotEditor.node.remove')}
        </Button>
      )}
    </Stack>
  );
}
