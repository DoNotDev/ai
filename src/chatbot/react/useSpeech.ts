'use client';
// packages/features/ai/src/chatbot/react/useSpeech.ts

/**
 * @fileoverview On-device speech for the chat widget
 * @description Dictation into the typing field (Web Speech `SpeechRecognition` with
 * `processLocally`: audio never leaves the device). Reports `available: false` where the
 * browser cannot do it on the device, and the widget then hides the microphone. Client-only: nothing runs during the server render.
 *
 * GOTCHA: `SpeechRecognition.available({ processLocally: true })` crashed headless Chromium
 * (UAT browser test, 2026-11-30). It only runs when the visitor presses the microphone, never on
 * mount, so opening the chat can never take the page down.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';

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

type OnDeviceAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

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

/**
 * Dictation state: `checking` while on-device support is checked (first press), `installing`
 * while the language pack downloads, `listening` while the microphone is open.
 */
export type DictationStatus = 'idle' | 'checking' | 'installing' | 'listening';

/** Return of {@link useDictation}. */
export interface UseDictationReturn {
  /**
   * True when the browser has the on-device API and it was not found unable for `lang`. The
   * check itself runs on the first press.
   */
  available: boolean;
  /** True once the first press found that this device cannot dictate `lang` on the device. */
  unsupported: boolean;
  status: DictationStatus;
  /** Starts listening, or stops when already listening. */
  toggle: () => void;
}

/**
 * On-device dictation with the words shown live: `onText` receives the transcript of the current
 * listening session so far (interim words included), each call replacing the previous one, until
 * the session ends. Recognition errors other than "no speech" go to `onError`.
 *
 * @param enabled - False: nothing is checked, `available` stays false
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
  /** `null` until checked (first press); checked again when the language changes. */
  const [availability, setAvailability] = useState<OnDeviceAvailability | null>(null);
  const [status, setStatus] = useState<DictationStatus>('idle');
  const [hasApi, setHasApi] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const callbacks = useRef({ onText, onError });
  callbacks.current = { onText, onError };

  // Only looks for the API (no call into it): the availability check waits for a press.
  useEffect(() => {
    setHasApi(enabled && typeof recognitionConstructor()?.available === 'function');
    setAvailability(null);
    return () => recognition.current?.abort();
  }, [enabled, lang]);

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
      setStatus('idle');
    };
    recognition.current = instance;
    setStatus('listening');
    instance.start();
  };

  const fail = (error: unknown) => {
    setStatus('idle');
    callbacks.current.onError(error instanceof Error ? error : new Error(String(error)));
  };

  /** Downloads the language pack when needed, then listens. */
  const prepare = (Recognition: SpeechRecognitionConstructor, result: OnDeviceAvailability) => {
    setAvailability(result);
    if (result === 'unavailable') {
      setStatus('idle');
      return;
    }
    if (result === 'available') {
      listen(Recognition);
      return;
    }
    if (!Recognition.install) {
      setAvailability('unavailable');
      setStatus('idle');
      return;
    }
    setStatus('installing');
    Recognition.install({ langs: [lang], processLocally: true }).then(
      (installed) => {
        if (!installed) {
          setAvailability('unavailable');
          fail(new Error(`Dictation: the ${lang} language pack could not be installed`));
          return;
        }
        setAvailability('available');
        listen(Recognition);
      },
      fail
    );
  };

  const toggle = () => {
    const Recognition = recognitionConstructor();
    if (!Recognition?.available) return;
    if (status === 'listening') {
      recognition.current?.stop();
      return;
    }
    if (status !== 'idle') return;
    if (availability !== null) {
      prepare(Recognition, availability === 'downloading' ? 'downloadable' : availability);
      return;
    }
    setStatus('checking');
    Recognition.available({ langs: [lang], processLocally: true }).then(
      (result) => prepare(Recognition, result),
      fail
    );
  };

  return {
    available: hasApi && availability !== 'unavailable',
    unsupported: hasApi && availability === 'unavailable',
    status,
    toggle,
  };
}
