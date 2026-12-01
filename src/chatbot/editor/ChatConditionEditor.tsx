'use client';
// packages/features/ai/src/chatbot/editor/ChatConditionEditor.tsx

/**
 * @fileoverview "Who sees it" editor
 * @description Edits a `ChatCondition` as a list of fact tests joined by "all" or "any": fact
 * (the app's facts from the registry, plus `channel` and "already saw" facts), test, value.
 * No test = everyone. A deeper condition (`not`, nesting) shows read-only in plain words with a
 * button to replace it. The sentence above always says who sees it.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useId, useState } from 'react';

import { Button, Input, Select, Stack, Text } from '@donotdev/components';
import type { ChatCondition } from '@donotdev/core';

import {
  CHAT_CLAUSE_OPS,
  describeChatCondition,
  fromChatClauses,
  isChatClauseComplete,
  toChatClauses,
} from './conditions';
import type {
  ChatClause,
  ChatClauseList,
  ChatClauseOp,
  ChatEditorFact,
  ChatEditorTranslate,
} from './conditions';

/** Props of {@link ChatConditionEditor}. */
export interface ChatConditionEditorProps {
  /** Heading of the group (translated: "Who sees it"). */
  label: string;
  condition: ChatCondition | undefined;
  facts: readonly ChatEditorFact[];
  onChange: (condition: ChatCondition | null) => void;
  t: ChatEditorTranslate;
  /** UI language (lists in the sentence). */
  uiLanguage: string;
}

const needsValue = (op: ChatClauseOp) => op !== 'truthy' && op !== 'falsy';

/**
 * Condition editor. Remount it (React `key`) when it edits another condition.
 *
 * @param props - Condition, facts, change callback
 * @returns The editor
 */
export function ChatConditionEditor({
  label,
  condition,
  facts,
  onChange,
  t,
  uiLanguage,
}: ChatConditionEditorProps) {
  const id = useId();
  // The list being edited: keeps a test whose value is not typed yet (not in the condition).
  const [list, setList] = useState<ChatClauseList | null>(() =>
    toChatClauses(condition)
  );
  const typeOf = (fact: string) =>
    facts.find((f) => f.name === fact)?.type ?? 'string';

  const update = (next: ChatClauseList) => {
    setList(next);
    onChange(fromChatClauses(next, typeOf));
  };
  const setClause = (index: number, clause: ChatClause) =>
    list &&
    update({
      ...list,
      clauses: list.clauses.map((c, i) => (i === index ? clause : c)),
    });

  const sentence = describeChatCondition(condition, facts, t, uiLanguage);
  const factOptions = facts.map((fact) => ({
    value: fact.name,
    label: fact.label,
  }));

  return (
    <Stack gap="tight" role="group" aria-labelledby={`${id}-title`}>
      <Text id={`${id}-title`} weight="semibold">
        {label}
      </Text>
      <Text level="small" variant="muted" aria-live="polite">
        {sentence}
      </Text>
      {list === null ? (
        <Stack direction="row" gap="tight" align="center" wrap="wrap">
          <Text level="small">{t('chatbotEditor.condition.complex')}</Text>
          <Button
            variant="outline"
            onClick={() => {
              setList({ mode: 'all', clauses: [] });
              onChange(null);
            }}
          >
            {t('chatbotEditor.condition.replace')}
          </Button>
        </Stack>
      ) : (
        <>
          {list.clauses.length > 1 && (
            <Select
              label={t('chatbotEditor.condition.mode')}
              value={list.mode}
              onValueChange={(mode) =>
                update({ ...list, mode: mode === 'any' ? 'any' : 'all' })
              }
              options={[
                { value: 'all', label: t('chatbotEditor.condition.all') },
                { value: 'any', label: t('chatbotEditor.condition.any') },
              ]}
            />
          )}
          {list.clauses.map((clause, index) => {
            const type = typeOf(clause.fact);
            const ops = CHAT_CLAUSE_OPS[type];
            const complete = isChatClauseComplete(clause, type);
            return (
              <Stack
                key={index}
                gap="tight"
                role="group"
                aria-label={t('chatbotEditor.condition.clause', {
                  position: index + 1,
                })}
              >
                <Select
                  label={t('chatbotEditor.condition.fact')}
                  value={clause.fact}
                  onValueChange={(fact) => {
                    const allowed = CHAT_CLAUSE_OPS[typeOf(fact)];
                    setClause(index, {
                      fact,
                      op: allowed.includes(clause.op) ? clause.op : 'truthy',
                      value: clause.value,
                    });
                  }}
                  options={factOptions}
                />
                <Select
                  label={t('chatbotEditor.condition.op')}
                  value={clause.op}
                  onValueChange={(op) => {
                    const next = ops.find((o) => o === op);
                    if (next) setClause(index, { ...clause, op: next });
                  }}
                  options={ops.map((op) => ({
                    value: op,
                    label: t(`chatbotEditor.op.${op}`),
                  }))}
                />
                {needsValue(clause.op) && (
                  <Input
                    key={`${clause.fact}:${clause.op}`}
                    label={t('chatbotEditor.condition.value')}
                    type={
                      type === 'number' && clause.op !== 'in'
                        ? 'number'
                        : 'text'
                    }
                    defaultValue={clause.value}
                    onBlur={(event) =>
                      setClause(index, {
                        ...clause,
                        value: event.currentTarget.value,
                      })
                    }
                  />
                )}
                {!complete && (
                  <Text level="small" variant="warning">
                    {t('chatbotEditor.condition.incomplete')}
                  </Text>
                )}
                <Button
                  variant="ghost"
                  intent="remove"
                  onClick={() =>
                    update({
                      ...list,
                      clauses: list.clauses.filter((_, i) => i !== index),
                    })
                  }
                >
                  {t('chatbotEditor.condition.removeClause')}
                </Button>
              </Stack>
            );
          })}
          <Button
            variant="outline"
            intent="add"
            disabled={facts.length === 0}
            onClick={() => {
              const first = facts[0];
              if (first) {
                update({
                  ...list,
                  clauses: [
                    ...list.clauses,
                    { fact: first.name, op: 'truthy', value: '' },
                  ],
                });
              }
            }}
          >
            {t('chatbotEditor.condition.addClause')}
          </Button>
        </>
      )}
    </Stack>
  );
}
