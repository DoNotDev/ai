'use client';
// packages/features/ai/src/chatbot/react/FilePicker.tsx

/**
 * @fileoverview Chat file picker
 * @description The [camera] and [attach] buttons of a question that takes files, the same in a
 * step (`ChatMessageView`) and in a form (`ChatForm`). It only picks: the store checks the files'
 * type and size.
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import type { ChangeEvent, ReactNode } from 'react';
import { Camera, Paperclip } from 'lucide-react';

import { FileButton, VisuallyHidden } from '@donotdev/components';
import type { AIFileRef, ChatStepView } from '@donotdev/core';

import { useChatShell } from './shell';

const CAMERA_GLYPH = <Camera size={18} aria-hidden="true" />;
const ATTACH_GLYPH = <Paperclip size={18} aria-hidden="true" />;

/** Props of {@link FilePicker}. */
export interface FilePickerProps {
  step: ChatStepView;
  /** What the step holds so far: files, or the references of files picked before. */
  picked: readonly (File | AIFileRef)[];
  locked: boolean;
  /** The files just chosen, at most the room left. */
  onPick: (added: readonly File[]) => void;
}

/**
 * A `files` step's picker: [camera] when the step takes only images (the device's camera on a
 * phone, the file dialog elsewhere), [attach] always. Off once the step holds its `max`.
 */
export function FilePicker({ step, picked, locked, onPick }: FilePickerProps) {
  const { t } = useChatShell().useTranslation('ai');
  const accept = step.accept?.join(',');
  const imagesOnly = step.accept?.every((type) => type.startsWith('image/')) ?? false;
  const full = step.max !== undefined && picked.length >= step.max;
  const add = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = '';
    const room = step.max === undefined ? chosen.length : step.max - picked.length;
    if (chosen.length > 0) onPick(chosen.slice(0, room));
  };
  const button = (glyph: ReactNode, label: string, camera: boolean) => (
    <FileButton
      variant="outline"
      label={
        <>
          {glyph}
          <VisuallyHidden>{label}</VisuallyHidden>
        </>
      }
      title={label}
      accept={accept}
      multiple={!camera && step.max !== 1}
      {...(camera ? { capture: 'environment' as const } : {})}
      disabled={locked || full}
      onChange={add}
    />
  );
  return (
    <>
      {imagesOnly ? button(CAMERA_GLYPH, t('chatbot.files.camera'), true) : null}
      {button(ATTACH_GLYPH, t('chatbot.files.attach'), false)}
    </>
  );
}
