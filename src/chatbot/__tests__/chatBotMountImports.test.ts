// packages/features/ai/src/chatbot/__tests__/chatBotMountImports.test.ts
// The page bundle carries ChatBotMount: its static import graph must not reach the store, its
// steps, the panel or its frame (they load with the bot, on intent). Dynamic `import()` is the
// intended boundary and is not followed. The light entry (`@donotdev/ai`, with the runtime
// provider) stays as light; the panel never reaches the page's store (a test pane running it on
// a store of its own never builds nor registers the page's bot).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The module file a relative specifier points to (`.ts`, `.tsx` or `/index.ts`). */
function resolveModule(from: string, specifier: string): string {
  const base = resolve(dirname(from), specifier);
  const found = ['.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((extension) => base + extension)
    .find(existsSync);
  if (!found) throw new Error(`Cannot resolve ${specifier} from ${from}`);
  return found;
}

/** Every file reached by static value imports and re-exports (type-only ones are erased). */
function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const statements = source.matchAll(
      /^(?:import|export)\s+(type\s+)?[^;]*?from\s+'(\.[^']*)'/gms
    );
    for (const [, typeOnly, specifier] of statements) {
      if (!typeOnly && specifier) visit(resolveModule(file, specifier));
    }
    for (const [, specifier] of source.matchAll(/^import\s+'(\.[^']*)'/gm)) {
      if (specifier) visit(resolveModule(file, specifier));
    }
  };
  visit(entry);
  return seen;
}

describe('ChatBotMount: the page bundle stays light', () => {
  const graph = [...staticGraph(resolve(ROOT, 'ChatBotMount.tsx'))].map((file) =>
    relative(ROOT, file)
  );

  it('keeps the launcher and the registry', () => {
    expect(graph).toContain('react/ChatLauncher.tsx');
    expect(graph).toContain('runtime.ts');
    expect(graph).toContain('useChatbot.ts');
  });

  it('never reaches the store, its steps, the panel, its frame or the bot', () => {
    const heavy = [
      'store/store.ts',
      'store/createStore.ts',
      'store/steps.ts',
      'store/select.ts',
      'store/transport.ts',
      'react/ChatPanel.tsx',
      'react/ChatPanelShell.tsx',
      'react/panelFrame.ts',
      'react/helpers.ts',
      'react/ChatWindow.tsx',
      'react/ChatBot.tsx',
    ];
    expect(graph.filter((file) => heavy.includes(file))).toEqual([]);
  });
});

describe('ChatTranscript: the light entry loads it on demand', () => {
  const graph = [...staticGraph(resolve(ROOT, 'LazyChatTranscript.ts'))].map((file) =>
    relative(ROOT, file)
  );

  it('never reaches the transcript, the message view or the builders', () => {
    const heavy = [
      'react/ChatTranscript.tsx',
      'react/ChatMessageView.tsx',
      'store/answers.ts',
      'store/store.ts',
    ];
    expect(graph.filter((file) => heavy.includes(file))).toEqual([]);
  });
});

describe('@donotdev/ai: the light entry stays light', () => {
  const graph = [...staticGraph(resolve(ROOT, '../index.ts'))].map((file) => relative(ROOT, file));

  it('keeps the runtime provider and the hook', () => {
    expect(graph).toContain('runtime.ts');
    expect(graph).toContain('useChatbot.ts');
  });

  it('never reaches the store, its factory or the panel', () => {
    const heavy = [
      'store/store.ts',
      'store/createStore.ts',
      'store/select.ts',
      'react/ChatPanel.tsx',
      'react/ChatWindow.tsx',
      'react/ChatBot.tsx',
    ];
    expect(graph.filter((file) => heavy.includes(file))).toEqual([]);
  });
});

describe('ChatPanel: independent of the page bot', () => {
  const graph = [...staticGraph(resolve(ROOT, 'react/ChatPanel.tsx'))].map((file) =>
    relative(ROOT, file)
  );

  it('reads the store factory, never the page bot singleton nor its window', () => {
    expect(graph).toContain('store/createStore.ts');
    expect(graph.filter((file) => ['store/store.ts', 'react/ChatWindow.tsx', 'react/ChatBot.tsx'].includes(file))).toEqual([]);
  });
});
