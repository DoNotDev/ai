'use client';
// packages/features/ai/src/chatbot/react/useSpeech.ts

/**
 * @fileoverview On-device speech for the chat widget
 * @description Dictation into the typing field (Web Speech `SpeechRecognition` with
 * `processLocally`: audio never leaves the device). Reports `available: false` where the
 * browser cannot do it on the device, and the widget then hides the microphone. Client-only: nothing runs during the server render.
 * Its state is the bot store's (`useChatbot('dictation')`, owner 2026-12-15): the device's support
 * is checked once per language and page, whatever the panel's remounts; the recognition itself
 * belongs to the mounted hook.
 *
 * GOTCHA: `SpeechRecognition.available({ processLocally: true })` crashed headless Chromium
 * (UAT browser test, 2026-11-30). It only runs when the visitor presses the microphone, never on
 * mount, so opening the chat can never take the page down.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';

import type { ChatDictation } from '@donotdev/core';

import { useChatbot } from '../useChatbot';

/** The parts of the Web Speech recognition API the widget uses (not in TypeScript's DOM lib). */
interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type OnDeviceAvailability = ChatDictation['support'][string];

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<OnDeviceAvailability>;
  install?: (options: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

/** The standard (unprefixed) constructor only: prefixed engines cannot promise on-device processing. */
function recognitionConstructor(): SpeechRecognitionConstructor | undefined {
  const scope = globalThis as unknown as { SpeechRecognition?: SpeechRecognitionConstructor };
  return scope.SpeechRecognition;
}

/** The API never appears or leaves during a visit: nothing to subscribe to. */
const noSubscribe = () => () => {};
/** Only looks for the API (no call into it): the availability check waits for a press. */
const hasOnDeviceApi = () => typeof recognitionConstructor()?.available === 'function';
const onServer = () => false;

/** Return of {@link useDictation}. */
export interface UseDictationReturn {
  /**
   * True when the browser has the on-device API and it was not found unable for `lang`, from the
   * first render and whether `enabled` or not (the microphone stays in place, only disabled). The
   * check itself runs on the first press.
   */
  available: boolean;
  /** True once the first press found that this device cannot dictate `lang` on the device. */
  unsupported: boolean;
  status: ChatDictation['status'];
  /** Starts listening, or stops when already listening. */
  toggle: () => void;
}

/**
 * On-device dictation with the words shown live: `onText` receives the transcript of the current
 * listening session so far (interim words included), each call replacing the previous one, until
 * the session ends. Recognition errors other than "no speech" go to `onError`. Its state is the
 * bot's (`useChatbot`: the page's bot, or the store a `ChatbotRuntimeProvider` gives).
 *
 * @param enabled - False: listening stops and a press does nothing (`available` is unchanged)
 * @param lang - BCP 47 language of the speech (the widget's UI language)
 * @param onText - Receives the session's transcript so far, on every change
 * @param onError - Receives recognition failures
 */
export function useDictation(
  enabled: boolean,
  lang: string,
  onText: (text: string) => void,
  onError: (error: Error) => void
): UseDictationReturn {
  const { status, support } = useChatbot('dictation');
  const setDictation = useChatbot('setDictation');
  /** Undefined until checked: the first press in this language. */
  const availability: OnDeviceAvailability | undefined = support[lang];
  const hasApi = useSyncExternalStore(noSubscribe, hasOnDeviceApi, onServer);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const callbacks = useRef({ onText, onError });
  callbacks.current = { onText, onError };

  useEffect(() => () => recognition.current?.abort(), [enabled, lang]);

  const listen = (Recognition: SpeechRecognitionConstructor) => {
    const instance = new Recognition();
    instance.lang = lang;
    instance.processLocally = true;
    instance.interimResults = true;
    instance.continuous = false;
    instance.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i]?.[0].transcript ?? '';
      }
      callbacks.current.onText(transcript.trim());
    };
    instance.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        callbacks.current.onError(new Error(`Dictation failed: ${event.error}`));
      }
    };
    instance.onend = () => {
      recognition.current = null;
      setDictation('idle');
    };
    recognition.current = instance;
    setDictation('listening', { [lang]: 'available' });
    instance.start();
  };

  /** Ends on a failure; `support`: what it showed of the device (an install refused). */
  const fail = (error: unknown, support?: OnDeviceAvailability) => {
    setDictation('idle', support && { [lang]: support });
    callbacks.current.onError(error instanceof Error ? error : new Error(String(error)));
  };

  /** Downloads the language pack when needed, then listens. */
  const prepare = (Recognition: SpeechRecognitionConstructor, result: OnDeviceAvailability) => {
    if (result === 'available') {
      listen(Recognition);
      return;
    }
    if (result === 'unavailable' || !Recognition.install) {
      setDictation('idle', { [lang]: 'unavailable' });
      return;
    }
    setDictation('installing', { [lang]: result });
    Recognition.install({ langs: [lang], processLocally: true }).then(
      (installed) => {
        if (!installed) {
          fail(new Error(`Dictation: the ${lang} language pack could not be installed`), 'unavailable');
          return;
        }
        listen(Recognition);
      },
      (error: unknown) => fail(error)
    );
  };

  const toggle = () => {
    const Recognition = recognitionConstructor();
    if (!enabled || !Recognition?.available) return;
    if (status === 'listening') {
      recognition.current?.stop();
      return;
    }
    if (status !== 'idle') return;
    if (availability !== undefined) {
      prepare(Recognition, availability === 'downloading' ? 'downloadable' : availability);
      return;
    }
    setDictation('checking');
    Recognition.available({ langs: [lang], processLocally: true }).then(
      (result) => prepare(Recognition, result),
      (error: unknown) => fail(error)
    );
  };

  return {
    available: hasApi && availability !== 'unavailable',
    unsupported: hasApi && availability === 'unavailable',
    status,
    toggle,
  };
}
