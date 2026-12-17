'use client';
// packages/features/ai/src/chatbot/react/ChatForm.tsx

/**
 * @fileoverview Chat form
 * @description A capability asked as one form (`CapabilityCard.form`): every question the answers
 * call for on one card, then [Envoyer] and [Annuler] (owner 2026-12-16: one screen, no question
 * after question). The form is its own summary. It holds nothing: the answers are the store's
 * (`live.form.values`), each change is sent to it (`onFill`), so a panel closed and opened again
 * loses none. Each question is a label, its control and, refused, why: one answer of several is a
 * dropdown (a single option is plain text); several answers, yes/no or one that can be left out
 * are the chat's reply buttons with the pick marked; files the chat's picker; a text a field
 * growing with it; or the host's own component for its format or field (`ChatbotHost.steps`).
 * An answer may bring links under its question (`step.links`: a parcel's tracking), a reminder that
 * asks nothing. [Envoyer] is never off: pressed too early, it says what is missing.
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

import { Select, Textarea } from '@donotdev/components';
import type { AIFileRef, ChatFormView, ChatStepView } from '@donotdev/core';

import { ChatChoices } from './ChatChoices';
import { ChatLinks } from './ChatLinks';
import type { ChatReply } from './ChatChoices';
import { MAX_HEIGHT, fitHeight } from './ChatTextField';
import { FilePicker } from './FilePicker';
import { invalidText } from './helpers';
import { BUBBLE_RADIUS } from './panelFrame';
import { useChatShell } from './shell';
import type { ChatStepRenderer } from './types';

/** Props of {@link ChatForm}. */
export interface ChatFormProps {
  /** The form's title (the capability's). */
  title: string;
  form: ChatFormView;
  /** The host's step components, by the step's format or field name. */
  steps: Readonly<Record<string, ChatStepRenderer>> | undefined;
  /** The bot works: nothing can be changed or sent. */
  locked: boolean;
  /** An answer changed (`undefined`: taken back). */
  onFill: (field: string, value: unknown) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

const formStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--gap-sm)',
  padding: 'var(--gap-sm)',
  borderRadius: BUBBLE_RADIUS,
  border: 'var(--border-width) solid var(--line-2)',
  background: 'var(--card)',
  color: 'var(--card-foreground)',
} as const;
const titleStyle = { margin: 0, font: 'inherit', fontWeight: 'var(--font-weight-medium)' } as const;
const questionStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'calc(var(--gap-sm) / 2)',
} as const;
const labelStyle = { fontSize: 'var(--font-size-sm)', fontWeight: 'var(--font-weight-medium)' } as const;
const mutedStyle = { color: 'var(--muted-foreground)', fontWeight: 'var(--font-weight-normal)' } as const;
const refusedStyle = { color: 'var(--destructive)', fontSize: 'var(--font-size-sm)' } as const;
const fieldStyle = { width: '100%', resize: 'none', maxHeight: MAX_HEIGHT, overflowY: 'hidden' } as const;

/** Props of a question's control. */
interface QuestionProps {
  step: ChatStepView;
  value: unknown;
  locked: boolean;
  onFill: (value: unknown) => void;
}

/** A question's links, one per line. */
const linksStyle = { whiteSpace: 'pre-line' } as const;

/** A control that is a field: the refusal's id describes it. */
type FieldQuestionProps = QuestionProps & { describedBy: string | undefined };

/** A typed answer: the field grows with its text. */
function TextQuestion({ step, value, locked, onFill, describedBy }: FieldQuestionProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = value === undefined ? '' : String(value);
  useEffect(() => {
    if (ref.current) fitHeight(ref.current);
  }, [text]);
  return (
    <Textarea
      ref={ref}
      name={step.field}
      aria-label={step.title}
      aria-invalid={step.invalid !== undefined}
      aria-describedby={describedBy}
      inputMode={step.kind === 'number' ? 'decimal' : undefined}
      maxLength={step.kind === 'text' ? step.max : undefined}
      rows={step.kind === 'text' ? 2 : 1}
      style={fieldStyle}
      disabled={locked}
      value={text}
      onChange={(event) => onFill(event.target.value === '' ? undefined : event.target.value)}
    />
  );
}

/** Files: each one picked is a reply (a press takes it back), the picker under them. */
function FilesQuestion({ step, value, locked, onFill }: QuestionProps) {
  const files = value === undefined ? [] : ([value].flat() as (File | AIFileRef)[]);
  return (
    <ChatChoices
      title={step.title}
      disabled={locked}
      replies={files.map((file, index) => ({ id: String(index), label: file.name ?? step.title, picked: true }))}
      leading={
        <FilePicker step={step} picked={files} locked={locked} onPick={(added) => onFill([...files, ...added])} />
      }
      onPick={(id) => onFill(files.filter((_, index) => String(index) !== id))}
    />
  );
}

/** One required answer of several: a dropdown, nothing picked for the visitor. */
function SelectQuestion({ step, value, locked, onFill, describedBy }: FieldQuestionProps) {
  const options = step.options ?? [];
  const [only] = options;
  if (only && options.length === 1) return <span>{only.title}</span>;
  // an option's value is any JSON scalar, a select's a string: its place in the list
  const picked = options.findIndex((option) => Object.is(option.value, value));
  return (
    <Select
      aria-label={step.title}
      aria-invalid={step.invalid !== undefined}
      aria-describedby={describedBy}
      disabled={locked}
      value={picked < 0 ? '' : String(picked)}
      options={options.map((option, index) => ({ value: String(index), label: option.title }))}
      onValueChange={(index) => onFill(options[Number(index)]?.value)}
    />
  );
}

/** Yes/no, several answers, or one that can be left out: reply buttons, a second press takes a pick back. */
function ChoiceQuestion({ step, value, locked, onFill }: QuestionProps) {
  const { t } = useChatShell().useTranslation('ai');
  const options =
    step.kind === 'boolean'
      ? [
          { value: true, title: t('chatbot.step.yes') },
          { value: false, title: t('chatbot.step.no') },
        ]
      : (step.options ?? []);
  const picked = value === undefined ? [] : [value].flat();
  const isOn = (option: unknown) => picked.some((v) => Object.is(v, option));
  const replies: ChatReply[] = options.map((option, index) => ({
    id: String(index),
    label: option.title,
    picked: isOn(option.value),
  }));
  return (
    <ChatChoices
      title={step.title}
      disabled={locked}
      replies={replies}
      onPick={(id) => {
        const option = options[Number(id)];
        if (!option) return;
        const on = isOn(option.value);
        if (step.kind === 'multi') {
          const next = on ? picked.filter((v) => !Object.is(v, option.value)) : [...picked, option.value];
          onFill(next.length > 0 ? next : undefined);
        } else if (!on) onFill(option.value);
        else if (!step.required) onFill(undefined);
      }}
    />
  );
}

/** A capability's questions on one card, then [Envoyer] and [Annuler]. */
export function ChatForm({ title, form, steps, locked, onFill, onSubmit, onCancel }: ChatFormProps) {
  const { t } = useChatShell().useTranslation('ai');
  const id = useId();

  /** The host's component for the step, else the chat's control for its kind. */
  const control = (props: QuestionProps, describedBy: string | undefined): ReactNode => {
    const { step } = props;
    const StepRenderer = steps?.[step.format ?? step.field];
    if (StepRenderer) return <StepRenderer step={step} answer={props.onFill} disabled={locked} />;
    if (step.kind === 'files') return <FilesQuestion {...props} />;
    if (step.kind === 'text' || step.kind === 'number') return <TextQuestion {...props} describedBy={describedBy} />;
    if (step.kind === 'enum' && step.required) return <SelectQuestion {...props} describedBy={describedBy} />;
    return <ChoiceQuestion {...props} />;
  };

  return (
    <div role="group" aria-labelledby={id} style={formStyle}>
      <h3 id={id} style={titleStyle}>
        {title}
      </h3>
      {form.steps.map((step) => {
        const refusedId = step.invalid === undefined ? undefined : `${id}-${step.field}`;
        return (
          <div key={step.field} style={questionStyle}>
            <span style={labelStyle}>
              {step.title}
              {step.required ? null : <span style={mutedStyle}> ({t('chatbot.step.optional')})</span>}
            </span>
            {control(
              { step, value: form.values[step.field], locked, onFill: (value) => onFill(step.field, value) },
              refusedId
            )}
            {step.links ? (
              <span style={linksStyle}>
                <ChatLinks links={step.links} afterText={false} />
              </span>
            ) : null}
            {step.invalid === undefined ? null : (
              <span id={refusedId} role="alert" style={refusedStyle}>
                {invalidText(step.invalid, t)}
              </span>
            )}
          </div>
        );
      })}
      {form.failed && !locked ? (
        <span role="alert" style={refusedStyle}>
          {form.failed.text ?? t(`chatbot.error.${form.failed.error}`)}
        </span>
      ) : null}
      <ChatChoices
        title={title}
        disabled={locked}
        replies={[]}
        actions={[
          { id: 'submit', label: t('chatbot.step.submit'), look: 'primary' },
          { id: 'cancel', label: t('chatbot.step.cancel'), look: 'quiet' },
        ]}
        onPick={(action) => (action === 'submit' ? onSubmit() : onCancel())}
      />
    </div>
  );
}
