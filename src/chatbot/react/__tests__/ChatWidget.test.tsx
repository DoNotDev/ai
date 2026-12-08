// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatTenant, ChatTurnContext, ChatTurnRecord } from '@donotdev/core';
import { CHAT_ROUTE, useOverlayStore } from '@donotdev/core';

import type { ChatConversationSummary } from '@donotdev/core';
import { ChatWidget } from '../ChatWidget';
import type { ChatResume } from '../botRuntime';
import { setChatbot, useChatbotStore } from '../../useChatbot';
import { resetChatbotStore } from './resetChatbotStore';

// These tests drive the conversation, not its pace: no typing time (the pace has its own tests
// in helpers.test.ts).
vi.mock('../helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../helpers')>()),
  getPaceDelay: () => 0,
}));

// Widget smoke tests (real component, happy-dom). Labels render as their i18n keys here.
const tenant: ChatTenant = {
  id: 'probe',
  namespace: 'chat',
  tree: {
    version: 1,
    welcome: { public: 'menu' },
    nodes: {
      menu: {
        kind: 'menu',
        text: { key: 'q' },
        choices: [
          { id: 'a', label: { key: 'a' }, next: 'bye' },
          { id: 'cart', label: { key: 'cart' }, next: 'openCart' },
        ],
      },
      openCart: { kind: 'action', action: 'openCart', next: 'bye' },
      bye: { kind: 'message', text: { key: 'bye' } },
      prompt: { kind: 'prompt', text: { key: 'describe' }, answer: 'about', placeholder: { key: 'example' }, intent: { key: 'describe.intent' }, next: 'bye' },
    },
    freeText: { when: { fact: 'signedIn', op: 'truthy' } },
  },
};

/** On-device speech stub: `available` must never run before the visitor presses the microphone. */
const available = vi.fn(() => Promise.resolve('unavailable'));
class FakeRecognition {
  static available = available;
  static install = () => Promise.resolve(true);
  lang = '';
  interimResults = false;
  continuous = false;
  processLocally = false;
  onresult = null;
  onerror = null;
  onend = null;
  start() {}
  stop() {}
  abort() {}
}
(globalThis as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeRecognition;

/**
 * happy-dom lays nothing out (every offsetWidth is 0): a visible button label then looks hidden and
 * the framework Tooltip, which only opens for buttons whose label is hidden, would open on focus.
 * Labels with text get a width, as in a browser.
 */
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains('dndev-interactive-label') && this.textContent !== '' ? 100 : 0;
  },
});

/** Phone or desktop layout: the widget reads `(max-width: 767px)` (below the tablet breakpoint). */
function setPhone(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const settle = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

/** Closes every overlay and the chat: a docked (desktop) chat survives `closeAll`, which is navigation's. */
const closeOverlays = () => {
  const store = useOverlayStore.getState();
  store.closeAll();
  store.closeChat();
};

afterEach(async () => {
  act(() => closeOverlays());
  // The bot's engine is the store's, not the mount's: each test starts with none (and no widget
  // left mounted by a failed test, which would create its engine again).
  cleanup();
  await act(() => resetChatbotStore());
});

/** A button of the transcript by its text. */
/** A stored conversation of `tenant` (welcome, the pick `a`, `bye`), as `conversation.open` resumes it. */
const resumed = (conversationId = 'stored'): ChatResume => {
  const at = '2026-11-01T10:00:00.000Z';
  const base = { at, conversationId };
  return {
    conversation: {
      conversationId,
      seq: 3,
      messages: [
        { ...base, id: `turn:${conversationId}:1`, actor: 'bot', nodeId: 'menu', seq: 1, outputs: [{ type: 'text', text: { key: 'q' } }, { type: 'choices', nodeId: 'menu', choices: [{ id: 'a', label: { key: 'a' } }] }] },
        { ...base, id: `turn:${conversationId}:2`, actor: 'user', nodeId: 'menu', seq: 2, outputs: [{ type: 'text', text: { key: 'a' } }], choiceId: 'a', saved: true },
        { ...base, id: `turn:${conversationId}:3`, actor: 'bot', nodeId: 'bye', seq: 3, outputs: [{ type: 'text', text: { key: 'bye' } }] },
      ],
      currentNodeId: 'bye',
      answers: {},
      visited: ['menu', 'bye'],
      typed: 0,
      ratings: {},
    },
  };
};

const logButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].find((b) => b.textContent === text);

/**
 * Leaves the welcome layout (W7: the first pick switches to the transcript), then reopens the
 * answered menu (W4: it folded to its pick) so its reply buttons show in the menu's bubble.
 */
const pickThenReopen = async () => {
  await waitFor(() => expect(logButton('a')).toBeDefined());
  await act(async () => {
    fireEvent.click(logButton('a')!);
    await new Promise((r) => setTimeout(r, 100));
  });
  await waitFor(() => expect(logButton('chatbot.changeAnswer')).toBeDefined());
  await act(async () => {
    fireEvent.click(logButton('chatbot.changeAnswer')!);
  });
};

describe('ChatWidget', () => {
  for (const signedIn of [false, true]) {
    it(`opens and renders the conversation (typing ${signedIn ? 'on' : 'off'})`, async () => {
      available.mockClear();
      const view = render(
        <ChatWidget
          tenant={tenant}
          facts={{ signedIn }}
          router={async () => ({ target: CHAT_ROUTE.UNCLEAR, confidence: 0.9 })}
          title={{ key: 't' }}
          launcherLabel={{ key: 'l' }}
          avatar={() => null}
          defaultOpen
        />
      );
      // Wait for the panel, never a fixed delay: it is `React.lazy` and this is the file's first
      // test, so it pays the cold import; under CPU load that took longer than the 200 ms sleep
      // this replaced and the log was still empty (flaky "expected 0 to be greater than 0").
      await waitFor(
        () => expect(document.querySelectorAll('[role=log] article').length).toBeGreaterThan(0),
        { timeout: 5000 }
      );
      expect(available).not.toHaveBeenCalled();
      view.unmount();
    }, 10000);
  }

  it('checks on-device dictation on the first press only, then says it is unavailable', async () => {
    available.mockClear();
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: true }}
        router={async () => ({ target: CHAT_ROUTE.UNCLEAR, confidence: 0.9 })}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    const mic = document.querySelector<HTMLButtonElement>('button[aria-label="chatbot.dictation.start"]');
    expect(mic).not.toBeNull();
    expect(available).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(mic!);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(available).toHaveBeenCalledTimes(1);
    expect(document.querySelector('button[aria-label="chatbot.dictation.start"]')).toBeNull();
    expect(document.body.textContent).toContain('chatbot.dictation.unavailable');
    view.unmount();
  }, 10000);

  for (const phone of [true, false]) {
    it(`opens from the overlay store as a ${phone ? 'full-screen modal' : 'non-modal'} dialog; Escape closes it`, async () => {
      setPhone(phone);
      const view = render(
        <ChatWidget
          tenant={tenant}
          facts={{ signedIn: false }}
          title={{ key: 't' }}
          launcherLabel={{ key: 'l' }}
          avatar={() => null}
        />
      );
      expect(document.querySelector('[role=dialog]')).toBeNull();
      act(() => useOverlayStore.getState().openChat());
      await settle(100);
      const dialog = document.querySelector<HTMLElement>('[role=dialog]');
      expect(dialog).not.toBeNull();
      expect(dialog!.getAttribute('aria-modal')).toBe(phone ? 'true' : null);
      // Named by its title; no description: no AI notice besides the title (owner W8).
      expect(document.getElementById(dialog!.getAttribute('aria-labelledby')!)?.textContent).toBe('t');
      expect(dialog!.getAttribute('aria-describedby')).toBeNull();
      // Status line under the title.
      expect(dialog!.querySelector('header')?.textContent).toContain('chatbot.status.online');
      await act(async () => {
        fireEvent.keyDown(dialog!, { key: 'Escape' });
      });
      expect(useOverlayStore.getState().isChatOpen).toBe(false);
      expect(document.querySelector('[role=dialog]')).toBeNull();
      view.unmount();
    }, 10000);
  }

  it('closes when another overlay opens, and when a chat action runs (before its handler)', async () => {
    setPhone(true);
    const openCart = vi.fn(() => {
      expect(useOverlayStore.getState().isChatOpen).toBe(false);
    });
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        actions={{ openCart }}
      />
    );
    act(() => useOverlayStore.getState().openChat());
    await settle(100);
    act(() => useOverlayStore.getState().openSheet());
    expect(document.querySelector('[role=dialog]')).toBeNull();

    act(() => useOverlayStore.getState().openChat());
    await settle(100);
    const choice = [...document.querySelectorAll('button')].find((b) => b.textContent === 'cart');
    expect(choice).toBeDefined();
    await act(async () => {
      fireEvent.click(choice!);
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(openCart).toHaveBeenCalledTimes(1);
    expect(useOverlayStore.getState().isChatOpen).toBe(false);
    view.unmount();
  }, 10000);

  // Owner 2026-12-01: results are dense rows using the conversation's full width, not the 85% bubble width.
  it('result cards span the conversation width', async () => {
    setPhone(false);
    const cardTenant: ChatTenant = {
      id: 'cards', namespace: 'chat',
      tree: { version: 1, welcome: { public: 'res' }, nodes: { res: { kind: 'resolve', resolver: 'find', level: 'L3', onError: 'res' } } },
    } as ChatTenant;
    const view = render(
      <ChatWidget
        tenant={cardTenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
        resolvers={{ find: async () => ({ outputs: [{ type: 'cards', kind: 'p', items: [{ name: 'a' }] }] }) }}
        cards={{ p: ({ item }) => <span>card-{String(item.name)}</span> }}
      />
    );
    await waitFor(() => expect(document.body.textContent).toContain('card-a'));
    const column = [...document.querySelectorAll('span')].find((e) => e.textContent === 'card-a')!.parentElement!.parentElement!;
    expect(column.style.width).toBe('100%');
    expect(column.style.alignSelf).toBe('stretch');
    view.unmount();
  }, 10000);

  // Owner 2026-12-01: a result opened from the chat keeps the conversation beside it on desktop;
  // on a phone the full-screen chat closes so the new page is seen.
  for (const phone of [false, true]) {
    it(`navigation ${phone ? 'closes the phone chat' : 'keeps the docked desktop chat open'}`, async () => {
      setPhone(phone);
      const view = render(
        <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
      );
      await settle(20);
      act(() => useOverlayStore.getState().openChat());
      expect(useOverlayStore.getState().isChatDocked).toBe(!phone);
      act(() => useOverlayStore.getState().closeAll());
      expect(useOverlayStore.getState().isChatOpen).toBe(!phone);
      view.unmount();
    }, 10000);
  }

  // Owner 2026-12-01: a flat card-coloured teaser did not read as the assistant speaking.
  it('the teaser bubble and its nib are accent-tinted (--chat-teaser)', async () => {
    setPhone(false);
    window.sessionStorage.clear();
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} teaser={{ text: { key: 'teaser' }, delayMs: 10 }} />
    );
    await settle(50);
    const bubble = [...document.querySelectorAll('button')].find((b) => b.textContent === 'teaser')!.parentElement!;
    expect(bubble.style.background).toBe('var(--chat-teaser)');
    const nib = bubble.querySelector<HTMLElement>('span[aria-hidden=true]')!;
    expect(nib.style.borderBlockStart).toContain('var(--chat-teaser)');
    view.unmount();
  }, 10000);

  it('a teaser click starts on its topic, not on the welcome menu', async () => {
    setPhone(false);
    window.sessionStorage.clear();
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        teaser={{ text: { key: 'teaser' }, delayMs: 10, start: 'prompt' }}
      />
    );
    await settle(50);
    const bubble = [...document.querySelectorAll('button')].find((b) => b.textContent === 'teaser');
    expect(bubble).toBeDefined();
    await act(async () => {
      fireEvent.click(bubble!);
      await new Promise((r) => setTimeout(r, 100));
    });
    const log = document.querySelector('[role=log]');
    expect(log?.textContent).toContain('describe');
    expect(log?.textContent).not.toContain('q');
    view.unmount();
  }, 10000);

  it('desktop: focus never lands on a reply button (a second Enter would pick it)', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await settle(100);
    const dialog = document.querySelector('[role=dialog]');
    expect(dialog?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.closest('[role=log]')?.contains(document.activeElement) && document.activeElement?.tagName === 'BUTTON').toBe(false);
    view.unmount();
  }, 10000);

  it('focus goes into the panel on every open, also when the conversation already waits (reopen)', async () => {
    setPhone(true);
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
      />
    );
    for (let round = 0; round < 2; round++) {
      act(() => useOverlayStore.getState().openChat());
      await settle(100);
      const dialog = document.querySelector('[role=dialog]');
      expect(dialog?.contains(document.activeElement)).toBe(true);
      // Phone: no field, no reply button takes the focus (no keyboard, no accidental pick): the log does.
      expect(document.activeElement?.getAttribute('role')).toBe('log');
      act(() => useOverlayStore.getState().closeChat());
      await settle(50);
    }
    view.unmount();
  }, 10000);

  it('typing bar: a pill and one round button (mic when empty, send with text); always there, disabled while typing is closed', async () => {
    setPhone(false);
    const { freeText: _freeText, ...buttonsOnly } = tenant.tree;
    const closed: ChatTenant = { ...tenant, tree: buttonsOnly };
    for (const [tree, composer] of [[tenant, true], [closed, false]] as const) {
      const view = render(
        <ChatWidget
          tenant={tree}
          facts={{ signedIn: true }}
          router={async () => ({ target: CHAT_ROUTE.UNCLEAR, confidence: 0.9 })}
          title={{ key: 't' }}
          launcherLabel={{ key: 'l' }}
          avatar={() => null}
          defaultOpen
        />
      );
      await settle(100);
      const field = document.querySelector<HTMLTextAreaElement>('textarea[name=message]');
      const mic = document.querySelector<HTMLButtonElement>('button[aria-label="chatbot.dictation.start"]');
      // The bar never goes away (WhatsApp): closed, the field and its button are disabled.
      expect(field).not.toBeNull();
      expect(field!.disabled).toBe(!composer);
      expect(field!.getAttribute('placeholder')).toBe(composer ? 'chatbot.typePlaceholder' : 'chatbot.typeClosed');
      if (!composer) {
        expect(document.querySelector<HTMLButtonElement>('button[aria-label="chatbot.send"]')?.disabled).toBe(true);
      }
      if (composer) {
        expect(mic).not.toBeNull();
        // One round button, never a disabled send beside a bare mic.
        expect(document.querySelector('button[aria-label="chatbot.send"]')).toBeNull();
        expect(mic?.getAttribute('data-variant')).toBe('accent');
        // No scrollbar in the empty field; the pill draws the surface (bare field).
        expect(field!.style.overflowY).toBe('hidden');
        expect(field!.hasAttribute('data-bare')).toBe(true);
        // Counter hidden until the text nears the limit (80 % of 100).
        expect(document.body.textContent).not.toContain('/100');
        await act(async () => {
          field!.value = 'hello';
          fireEvent.input(field!);
        });
        expect(document.querySelector('button[aria-label="chatbot.dictation.start"]')).toBeNull();
        expect(document.querySelector('button[aria-label="chatbot.send"]')?.getAttribute('data-variant')).toBe('accent');
      }
      act(() => closeOverlays());
      view.unmount();
    }
  }, 10000);

  it('a prompt node opens the typing field even for a visitor who cannot type freely, with its placeholder and the framework limit', async () => {
    setPhone(false);
    const promptFirst: ChatTenant = { ...tenant, tree: { ...tenant.tree, welcome: { public: 'prompt' } } };
    // On topic: the message is the prompt's answer.
    const router = vi.fn(async () => ({ target: 'step:prompt', confidence: 0.9 }));
    const view = render(
      <ChatWidget
        tenant={promptFirst}
        facts={{ signedIn: false }}
        router={router}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await settle(100);
    const field = document.querySelector<HTMLTextAreaElement>('textarea[name=message]');
    expect(field?.getAttribute('placeholder')).toBe('example');
    expect(field?.maxLength).toBe(CHAT_ROUTE.TEXT_MAX);
    expect(document.activeElement).toBe(field);
    await act(async () => {
      field!.value = 'peaux sensibles';
      fireEvent.input(field!);
      fireEvent.keyDown(field!, { key: 'Enter' });
      // Sent: the field empties at once, not after the bot answered.
      expect(field!.value).toBe('');
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(document.querySelector('[role=log]')?.textContent).toContain('peaux sensibles');
    expect(router).toHaveBeenCalledTimes(1);
    // Answered: typing closes (the bar stays, disabled).
    expect(document.querySelector<HTMLTextAreaElement>('textarea[name=message]')?.disabled).toBe(true);
    // The field closed under the focus: the log takes it, not the panel frame.
    expect(document.activeElement?.getAttribute('role')).toBe('log');
    view.unmount();
  }, 10000);

  for (const phone of [true, false]) {
    it(`header: New conversation, Close as icon buttons; Download only with transcript (${phone ? 'phone' : 'wide'})`, async () => {
      setPhone(phone);
      const labelsOf = async (transcript: boolean | undefined) => {
        const view = render(
          <ChatWidget
            tenant={tenant}
            facts={{ signedIn: false }}
            title={{ key: 't' }}
            launcherLabel={{ key: 'l' }}
            avatar={() => null}
            transcript={transcript}
            defaultOpen
          />
        );
        await settle(100);
        const header = document.querySelector('[role=dialog] header');
        const labels = [...(header?.querySelectorAll('button') ?? [])].map((b) => b.getAttribute('aria-label'));
        act(() => closeOverlays());
        view.unmount();
        return labels;
      };
      // Opt-in (default false): support-style bots only.
      expect(await labelsOf(undefined)).toEqual(['chatbot.newConversation', 'chatbot.close']);
      expect(await labelsOf(true)).toEqual([
        'chatbot.newConversation',
        'chatbot.transcript.download',
        'chatbot.close',
      ]);
    }, 10000);
  }

  // Owner 2026-12-01 (C20): no visible shadow nor hover on UAT; the shop's soft card shadows
  // (6 % ink) hid the launcher's. Own tokens the theme can strengthen, and a lift on mouse hover.
  it('launcher: lifted by its own shadow token; a mouse hover raises it 2px with the hover token', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
    );
    await settle(50);
    const wrap = document.querySelector<HTMLElement>('button[aria-label="l"]')!.parentElement!;
    expect(wrap.style.boxShadow).toBe('var(--chat-launcher-shadow)');
    expect(wrap.style.transform).toBe('');
    fireEvent.pointerEnter(wrap, { pointerType: 'mouse' });
    expect(wrap.style.boxShadow).toBe('var(--chat-launcher-shadow-hover)');
    expect(wrap.style.transform).toBe('translateY(-2px)');
    fireEvent.pointerLeave(wrap);
    expect(wrap.style.boxShadow).toBe('var(--chat-launcher-shadow)');
    view.unmount();
  });

  it('wide screens: the docked panel stays open on a click or focus in the page, Escape there closes it; the launcher is a bottom Floating', async () => {
    setPhone(false);
    const page = document.createElement('button');
    page.textContent = 'page';
    document.body.append(page);
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
      />
    );
    const launcher = document.querySelector('button[aria-label="l"]');
    expect(launcher?.closest('.dndev-floating-control')?.getAttribute('data-placement')).toBe('bottom-end');
    // A speech-bubble cue next to the avatar, decorative (the launcher's label names the chat).
    const cue = launcher?.parentElement?.querySelector('span[aria-hidden="true"] svg');
    expect(cue).not.toBeNull();
    act(() => useOverlayStore.getState().openChat());
    await settle(100);
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    // W5b (owner 2026-12-05): no light dismiss on desktop; the panel stays beside the page.
    await act(async () => {
      page.focus();
      fireEvent.pointerDown(page);
      fireEvent.click(page);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(useOverlayStore.getState().isChatOpen).toBe(true);
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    expect(document.activeElement).toBe(page);
    // Escape closes it without moving focus into it first (WCAG 2.4.11).
    await act(async () => {
      fireEvent.keyDown(page, { key: 'Escape' });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(useOverlayStore.getState().isChatOpen).toBe(false);
    page.remove();
    view.unmount();
  }, 10000);
  describe('turn context: entry and device', () => {
    const contexts = async (phone: boolean, open: (view: ReturnType<typeof render>) => Promise<void>) => {
      setPhone(phone);
      window.sessionStorage.clear();
      const seen: ChatTurnContext[] = [];
      const view = render(
        <ChatWidget
          tenant={tenant}
          facts={{ signedIn: false }}
          title={{ key: 't' }}
          launcherLabel={{ key: 'l' }}
          avatar={() => null}
          teaser={{ text: { key: 'teaser' }, delayMs: 10 }}
          onTurn={(_turn, context) => seen.push(context)}
        />
      );
      await open(view);
      await settle(100);
      view.unmount();
      return seen;
    };

    it('launcher click: entry launcher; layout from the compact query', async () => {
      const seen = await contexts(true, async () => {
        const launcher = document.querySelector<HTMLButtonElement>('button[aria-label="l"]');
        await act(async () => {
          fireEvent.click(launcher!);
        });
      });
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((c) => c.entry === 'launcher' && c.device === 'phone')).toBe(true);
    }, 10000);

    it('teaser click: entry teaser', async () => {
      const seen = await contexts(false, async () => {
        await settle(50);
        const bubble = [...document.querySelectorAll('button')].find((b) => b.textContent === 'teaser');
        await act(async () => {
          fireEvent.click(bubble!);
        });
      });
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((c) => c.entry === 'teaser' && c.device === 'desktop')).toBe(true);
    }, 10000);

    it('opened from the overlay store (a link, openChat): entry link', async () => {
      const seen = await contexts(false, async () => {
        act(() => useOverlayStore.getState().openChat());
      });
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((c) => c.entry === 'link')).toBe(true);
    }, 10000);
  });

  describe('answer rating: a 👍 / 👎 pair on every bot message', () => {
    it('rates any bot message, changeable; the pick stays marked on its menu, no visitor bubble', async () => {
      setPhone(false);
      window.sessionStorage.clear();
      const turns: ChatTurnRecord[] = [];
      const view = render(
        <ChatWidget
          tenant={tenant}
          facts={{ signedIn: false }}
          title={{ key: 't' }}
          launcherLabel={{ key: 'l' }}
          avatar={() => null}
          onTurn={(turn) => {
            turns.push(turn);
          }}
        />
      );
      act(() => useOverlayStore.getState().openChat());
      await settle(100);
      const reply = (text: string) =>
        [...document.querySelectorAll('[role=log] button')].find((b) => b.textContent === text);
      await act(async () => {
        fireEvent.click(reply('a')!);
        await new Promise((r) => setTimeout(r, 100));
      });
      await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
      expect(document.querySelector('[role=log] article[data-actor=user]')).toBeNull();
      // The answered menu folded to its pick (W4): a line, no reply buttons.
      expect(reply('chatbot.changeAnswer')).toBeDefined();
      expect(reply('cart')).toBeUndefined();
      expect(document.querySelector('[role=log]')?.textContent).toContain('achatbot.pickedchatbot.changeAnswer');
      const thumb = (value: 'up' | 'down') =>
        document.querySelectorAll<HTMLButtonElement>(`[role=log] button[aria-label="chatbot.rating.${value}"]`);
      // Every bot message has its pair (owner 2026-12-05): the menu ('pick' with its replies) and 'bye'.
      expect(thumb('up')).toHaveLength(2);
      // On the answer's time line, 👎 then 👍 (owner sketch 2026-12-05).
      const group = thumb('up')[1]!.closest('[role=group]')!;
      expect([...group.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([
        'chatbot.rating.down',
        'chatbot.rating.up',
      ]);
      expect(group.parentElement?.querySelector('time')).not.toBeNull();
      await act(async () => {
        fireEvent.click(thumb('down')[1]!);
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(thumb('down')[1]?.getAttribute('aria-pressed')).toBe('true');
      await act(async () => {
        fireEvent.click(thumb('up')[1]!);
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(turns.flatMap((x) => (x.input?.ratedSeq !== undefined ? [x.input.rating] : []))).toEqual([
        'down',
        'up',
      ]);
      view.unmount();
    }, 10000);
  });

  it('more than three choices: one "see options" button opening a list inside the panel', async () => {
    setPhone(false);
    const wide: ChatTenant = {
      ...tenant,
      tree: {
        ...tenant.tree,
        nodes: {
          ...tenant.tree.nodes,
          menu: {
            kind: 'menu',
            text: { key: 'q' },
            choices: [{ id: 'go', label: { key: 'go' }, next: 'wide' }],
          },
          wide: {
            kind: 'menu',
            text: { key: 'w' },
            choices: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: { key: id }, next: 'bye' })),
          },
        },
      },
    };
    const view = render(
      <ChatWidget tenant={wide} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    // The welcome's chips first (W7), then the wide menu in the transcript.
    await waitFor(() => expect(logButton('go')).toBeDefined());
    await act(async () => {
      fireEvent.click(logButton('go')!);
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(logButton('chatbot.options')).toBeDefined());
    const panel = document.querySelector('[role=dialog]')!;
    expect([...panel.querySelectorAll('button')].some((b) => b.textContent === 'a')).toBe(false);
    const options = [...panel.querySelectorAll('button')].find((b) => b.textContent === 'chatbot.options');
    expect(options).toBeDefined();
    await act(async () => {
      fireEvent.click(options!);
      await new Promise((r) => setTimeout(r, 50));
    });
    const sheet = [...document.querySelectorAll('[role=dialog]')].find((d) => d !== panel);
    expect(sheet).toBeDefined();
    expect(panel.contains(sheet!)).toBe(true);
    const rows = [...sheet!.querySelectorAll('[role=listitem] button')].map((b) => b.textContent);
    expect(rows).toEqual(['a', 'b', 'c', 'd']);
    await act(async () => {
      fireEvent.click([...sheet!.querySelectorAll('[role=listitem] button')][2]!);
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    // Answered, the list menu folds too; « Change answer » opens its list again, the pick marked.
    expect(logButton('chatbot.options')).toBeUndefined();
    // Two folded menus now (the welcome's and the list): the list's link is the last.
    const links = [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].filter(
      (b) => b.textContent === 'chatbot.changeAnswer'
    );
    expect(links).toHaveLength(2);
    expect(links[1]!.getAttribute('aria-haspopup')).toBe('dialog');
    await act(async () => {
      fireEvent.click(links[1]!);
      await new Promise((r) => setTimeout(r, 50));
    });
    const again = [...document.querySelectorAll('[role=dialog]')].find((d) => d !== panel);
    expect([...again!.querySelectorAll('[role=listitem] button')].map((b) => b.textContent)).toEqual([
      'a',
      'b',
      'cchatbot.picked',
      'd',
    ]);
    view.unmount();
  }, 10000);

  it("the launcher's chat cue is --accent with its dots in --accent-foreground", () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
    );
    const cue = document.querySelector('button[aria-label="l"]')?.parentElement?.querySelector<HTMLElement>('span[aria-hidden="true"]');
    expect(cue?.style.background).toBe('var(--accent)');
    expect(cue?.style.color).toBe('var(--accent-foreground)');
    view.unmount();
  });

  describe('transcript scroll: the latest message stays in view', () => {
    /** Layout happy-dom does not compute: the log's heights. */
    const metrics = { scrollHeight: 1000, clientHeight: 300 };
    /** The log's ResizeObserver callbacks (happy-dom's never fires). */
    const resized: (() => void)[] = [];
    class FakeResizeObserver {
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    const setup = () => {
      resized.length = 0;
      metrics.scrollHeight = 1000;
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      for (const name of ['scrollHeight', 'clientHeight'] as const) {
        Object.defineProperty(HTMLElement.prototype, name, {
          configurable: true,
          get(this: HTMLElement) {
            return this.getAttribute('role') === 'log' ? metrics[name] : 0;
          },
        });
      }
    };
    const teardown = () => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    };
    const log = () => document.querySelector<HTMLElement>('[role=log]');
    const scrollButton = () => document.querySelector('button[aria-label="chatbot.scrollDown"]');
    /** Opens on a lookup's answer (an error line): the transcript, not the welcome layout (W7). */
    const lookupFirst: ChatTenant = {
      ...tenant,
      tree: {
        ...tenant.tree,
        welcome: { public: 'look' },
        nodes: {
          ...tenant.tree.nodes,
          look: { kind: 'resolve', resolver: 'look', level: 'L2', next: 'bye', onError: 'bye' },
        },
      },
    };
    const resolvers = {
      look: async () => ({ outputs: [{ type: 'error' as const, text: { key: 'oops' } }] }),
    };
    const openAndWait = async () => {
      act(() => useOverlayStore.getState().openChat());
      await waitFor(() => expect(log()?.querySelectorAll('article').length).toBeGreaterThan(0));
    };

    it('opens on the latest message, reopening included (no scroll-to-bottom button)', async () => {
      setup();
      setPhone(false);
      const view = render(
        <ChatWidget tenant={lookupFirst} resolvers={resolvers} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
      );
      await openAndWait();
      await waitFor(() => expect(log()!.scrollTop).toBe(1000));
      // Scrolled up: the button shows.
      act(() => {
        log()!.scrollTop = 0;
        fireEvent.scroll(log()!);
      });
      await waitFor(() => expect(scrollButton()).not.toBeNull());
      act(() => useOverlayStore.getState().closeChat());
      await waitFor(() => expect(log()).toBeNull());
      await openAndWait();
      await waitFor(() => expect(log()!.scrollTop).toBe(1000));
      expect(scrollButton()).toBeNull();
      view.unmount();
      teardown();
    }, 10000);

    it('follows content that grows later (an image loads) at the bottom; scrolled up, it shows the button instead', async () => {
      setup();
      setPhone(false);
      const view = render(
        <ChatWidget tenant={lookupFirst} resolvers={resolvers} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
      );
      await openAndWait();
      await waitFor(() => expect(resized.length).toBeGreaterThan(0));
      metrics.scrollHeight = 1400;
      act(() => resized.forEach((callback) => callback()));
      expect(log()!.scrollTop).toBe(1400);
      expect(scrollButton()).toBeNull();
      act(() => {
        log()!.scrollTop = 200;
        fireEvent.scroll(log()!);
      });
      metrics.scrollHeight = 1800;
      act(() => resized.forEach((callback) => callback()));
      expect(log()!.scrollTop).toBe(200);
      await waitFor(() => expect(scrollButton()).not.toBeNull());
      view.unmount();
      teardown();
    }, 10000);

    // UAT 2026-12-05: the welcome overflowed a docked panel and the log scrolled to its bottom,
    // the large avatar cut off under the header.
    it('the welcome layout reads from the top: never bottom-followed; the first pick goes to the bottom', async () => {
      setup();
      setPhone(false);
      const view = render(
        <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
      );
      await openAndWait();
      expect(document.querySelector('[data-chat-welcome]')).not.toBeNull();
      // Docked desktop panel: compact 36px chips.
      expect(logButton('a')!.style.minHeight).toBe('calc(0.75 * var(--touch-target))');
      await waitFor(() => expect(resized.length).toBeGreaterThan(0));
      expect(log()!.scrollTop).toBe(0);
      metrics.scrollHeight = 1400;
      act(() => resized.forEach((callback) => callback()));
      expect(log()!.scrollTop).toBe(0);
      expect(scrollButton()).toBeNull();
      await act(async () => {
        fireEvent.click(logButton('a')!);
        await new Promise((r) => setTimeout(r, 100));
      });
      await waitFor(() => expect(log()!.scrollTop).toBe(1400));
      view.unmount();
      teardown();
    }, 10000);

    // Regression (UAT 2026-12-01 N5 / C3): the event of the log's own scroll to the bottom arrived
    // after more content (the follow-up menu under result cards) was added: not at the bottom any
    // more, it unpinned the log, and the last menu stayed under the typing bar.
    it('stays pinned when its own scroll event lands after content grew; only a scroll up unpins', async () => {
      setup();
      setPhone(false);
      const view = render(
        <ChatWidget tenant={lookupFirst} resolvers={resolvers} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
      );
      await openAndWait();
      await waitFor(() => expect(resized.length).toBeGreaterThan(0));
      // Its scroll to the bottom of 1400 (1100 + 300 visible), then 141px more before the event.
      act(() => {
        metrics.scrollHeight = 1400;
        log()!.scrollTop = 1100;
        metrics.scrollHeight = 1541;
        fireEvent.scroll(log()!);
      });
      act(() => resized.forEach((callback) => callback()));
      expect(log()!.scrollTop).toBe(1541);
      expect(scrollButton()).toBeNull();
      // The visitor scrolls up: unpinned, growth no longer moves the log.
      act(() => {
        log()!.scrollTop = 900;
        fireEvent.scroll(log()!);
      });
      metrics.scrollHeight = 1700;
      act(() => resized.forEach((callback) => callback()));
      expect(log()!.scrollTop).toBe(900);
      await waitFor(() => expect(scrollButton()).not.toBeNull());
      view.unmount();
      teardown();
    }, 10000);
  });

  // Owner 2026-12-01 (C11b): no message menu. A chevron, a long-press and a captured right click
  // replaced the browser's own copy and the phone's text selection with a slower one.
  it('a bot bubble has no menu: no chevron, the browser keeps its own context menu', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    await pickThenReopen();
    const bubble = logButton('cart')!.closest('[role=toolbar]')!.parentElement!;
    expect(document.querySelector('[role=log] [aria-haspopup=menu]')).toBeNull();
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    bubble.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
    view.unmount();
  }, 10000);

  // C8/C9: a bubble carrying reply buttons takes the row's full width however short its text;
  // C14: the reply's keyboard focus ring is inset only (no outer halo past the bubble's edges).
  it('a menu bubble spans the row width; its replies have no outer focus halo', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    await pickThenReopen();
    const reply = () => logButton('cart');
    const group = reply()!.closest('[role=toolbar]')!;
    const bubble = group.parentElement!;
    const row = bubble.parentElement!;
    expect(row.style.width).toBe('85%');
    expect(bubble.style.flex).toBe('1 1 auto');
    // The assistant's bubble takes its own token (a theme may swap it with the visitor's, owner 2026-12-01).
    expect(bubble.style.background).toBe('var(--chat-bubble-in)');
    expect(reply()!.style.getPropertyValue('--shadow-focus')).toBe('inset 0 0 0 var(--border-width) var(--ring)');
    expect(reply()!.style.getPropertyValue('--shadow-interactive')).toBe('0 0 0 0 transparent');
    view.unmount();
  }, 10000);

  it('no tooltip opens on the chat icon buttons after a reply is picked', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
    );
    act(() => useOverlayStore.getState().openChat());
    const choice = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'a');
    await waitFor(() => expect(choice()).toBeDefined());
    act(() => {
      choice()!.focus();
      fireEvent.click(choice()!);
    });
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    expect(document.querySelector('[role=tooltip]')).toBeNull();
    view.unmount();
  }, 10000);
});

/** A menu with two answers that both stay in the chat, and a third that ends its branch too. */
const twoWays: ChatTenant = {
  ...tenant,
  tree: {
    ...tenant.tree,
    nodes: {
      ...tenant.tree.nodes,
      menu: {
        kind: 'menu',
        text: { key: 'q' },
        choices: [
          { id: 'yes', label: { key: 'yes' }, next: 'pro' },
          { id: 'no', label: { key: 'no' }, next: 'bye' },
          { id: 'maybe', label: { key: 'maybe' }, next: 'bye' },
        ],
      },
      pro: { kind: 'message', text: { key: 'pro' } },
    },
  },
};

const clickLog = async (text: string) => {
  await waitFor(() => expect(logButton(text)).toBeDefined());
  await act(async () => {
    fireEvent.click(logButton(text)!);
    await new Promise((r) => setTimeout(r, 100));
  });
};

describe('ChatWidget answered menus (W4), keyboard (W6), welcome (W7)', () => {
  it('an answered menu folds to its latest pick; « Change answer » reopens it, only the latest pick ticked', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={twoWays} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    await clickLog('yes');
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('pro'));
    // Folded: one line, the pick and the link; the other replies are gone.
    expect(logButton('no')).toBeUndefined();
    expect(document.querySelector('[role=log] [role=toolbar]')).toBeNull();
    await act(async () => {
      fireEvent.click(logButton('chatbot.changeAnswer')!);
    });
    // Reopened: every reply, the pick marked and holding the focus (the link is gone).
    expect(logButton('chatbot.changeAnswer')).toBeUndefined();
    expect(document.activeElement).toBe(logButton('yeschatbot.picked'));
    await clickLog('no');
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    // The new branch ran at the bottom; the menu folded again to the new pick, one tick only.
    const log = document.querySelector('[role=log]')!;
    expect(log.textContent).toContain('nochatbot.pickedchatbot.changeAnswer');
    expect(log.textContent!.match(/chatbot\.picked/g)).toHaveLength(1);
    expect(log.textContent!.indexOf('pro')).toBeLessThan(log.textContent!.indexOf('bye'));
    view.unmount();
  }, 10000);

  it('one tab stop per menu (the toolbar; a reopened menu focuses the picked reply); arrows, Home and End move inside it; a folded menu exposes only its link', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={twoWays} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    // The welcome's chips: an APG toolbar (Radix): the toolbar is the one tab stop and hands the focus to the first reply.
    await waitFor(() => expect(logButton('yes')).toBeDefined());
    const chips = logButton('yes')!.closest('[role=toolbar]')!;
    expect(chips.getAttribute('aria-label')).toBe('q');
    // Radix moves the focus in a timeout after the key.
    const key = (name: string) =>
      act(async () => {
        fireEvent.keyDown(document.activeElement!, { key: name });
        await new Promise((r) => setTimeout(r, 0));
      });
    const stops = () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=log] [role=toolbar] button')].map((b) => b.tabIndex);
    expect(chips.tabIndex).toBe(0);
    expect(stops()).toEqual([-1, -1, -1]);
    act(() => chips.focus());
    expect(document.activeElement).toBe(logButton('yes'));
    expect(stops()).toEqual([0, -1, -1]);
    await key('ArrowRight');
    expect(document.activeElement).toBe(logButton('no'));
    expect(stops()).toEqual([-1, 0, -1]);
    await key('End');
    expect(document.activeElement).toBe(logButton('maybe'));
    await key('ArrowDown'); // horizontal chips: Up / Down do not move
    expect(document.activeElement).toBe(logButton('maybe'));
    await key('ArrowRight'); // wraps to the first
    expect(document.activeElement).toBe(logButton('yes'));
    await key('Home');
    expect(document.activeElement).toBe(logButton('yes'));
    await clickLog('no');
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    // Folded: its only control is « Change answer », a normal tab stop.
    expect(document.querySelectorAll('[role=log] [role=toolbar]')).toHaveLength(0);
    expect(logButton('chatbot.changeAnswer')!.tabIndex).toBe(0);
    await act(async () => {
      fireEvent.click(logButton('chatbot.changeAnswer')!);
    });
    // Reopened: a vertical toolbar, the picked reply its tab stop; Up moves to the previous reply.
    const toolbar = document.querySelector('[role=log] [role=toolbar]')!;
    expect(toolbar.getAttribute('aria-orientation')).toBe('vertical');
    expect(stops()).toEqual([-1, 0, -1]);
    await key('ArrowUp');
    expect(document.activeElement).toBe(logButton('yes'));
    view.unmount();
  }, 10000);

  it('opens on the welcome layout until the visitor acts: avatar large, name, text, its rating, chips', async () => {
    setPhone(true);
    const placements: string[] = [];
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={({ placement }) => {
          placements.push(placement);
          return <span data-avatar={placement} />;
        }}
        defaultOpen
      />
    );
    await waitFor(() => expect(document.querySelector('[data-chat-welcome]')?.textContent).toContain('q'));
    const welcome = document.querySelector<HTMLElement>('[data-chat-welcome]')!;
    // The host's large avatar (its launcher placement) and the bot's name as the heading.
    expect(welcome.querySelector('[data-avatar=launcher]')).not.toBeNull();
    expect(welcome.querySelector('h3')?.textContent).toBe('t');
    // The welcome message can be rated (every bot message, D8), its pair under the text.
    expect(welcome.querySelector('button[aria-label="chatbot.rating.up"]')).not.toBeNull();
    // The root menu's replies as chips; no bubble yet.
    expect(welcome.querySelector('[role=toolbar]')?.textContent).toBe('acart');
    // Phone (touch): chips at the full touch-target height (36px only in the docked desktop panel).
    expect(welcome.querySelector<HTMLElement>('[role=toolbar] button')!.style.minHeight).toBe('var(--touch-target)');
    expect(document.querySelectorAll('[role=log] article')).toHaveLength(1);
    await clickLog('a');
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    // The first tap switches to the transcript: the welcome message is a bubble, folded to the pick.
    expect(document.querySelector('[data-chat-welcome]')).toBeNull();
    expect(document.querySelector('[role=log] article')?.textContent).toMatch(/^tq.*achatbot\.pickedchatbot\.changeAnswer$/);
    view.unmount();
  }, 10000);

  it('out of scope: its line and one hand-over button; typing stays open; the button runs the hand-over and folds', async () => {
    setPhone(false);
    const contact = vi.fn();
    const view = render(
      <ChatWidget
        tenant={{ ...twoWays, tree: { ...twoWays.tree, replies: { contactButton: [{ key: 'write' }] } } }}
        facts={{ signedIn: true }}
        router={async () => ({ target: CHAT_ROUTE.OUT_OF_SCOPE, confidence: 0.9 })}
        contactAction="contact"
        actions={{ contact }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await waitFor(() => expect(document.querySelector('[data-chat-welcome]')).not.toBeNull());
    const field = document.querySelector<HTMLTextAreaElement>('textarea[name=message]')!;
    await act(async () => {
      field.value = 'do you sell bags?';
      fireEvent.input(field);
      fireEvent.keyDown(field, { key: 'Enter' });
      await new Promise((r) => setTimeout(r, 100));
    });
    const reply = () =>
      [...document.querySelectorAll<HTMLElement>('[role=log] article')].find((a) =>
        a.textContent?.includes('chatbot.replies.outOfScope')
      )!;
    await waitFor(() => expect(reply()).toBeDefined());
    const rows = () => [...reply().querySelectorAll('[role=toolbar]')];
    expect(rows().map((row) => row.textContent)).toEqual(['write']);
    // Typing stays open: the visitor stays at the menu.
    expect(field.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(rows()[0]!.querySelector('button')!);
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(contact).toHaveBeenCalledTimes(1);
    // The hand-over closed the panel (every chat action does): open it again.
    act(() => useOverlayStore.getState().openChat());
    await waitFor(() => expect(reply()).toBeDefined());
    expect(rows()).toHaveLength(0);
    expect(reply().textContent).toContain('writechatbot.pickedchatbot.changeAnswer');
    view.unmount();
  }, 10000);

  it('blocked: the blocked reply, and the typing field closes for the rest of the conversation', async () => {
    setPhone(false);
    const router = vi.fn(async () => ({ target: CHAT_ROUTE.BLOCKED, confidence: null }));
    const view = render(
      <ChatWidget
        tenant={twoWays}
        facts={{ signedIn: true }}
        router={router}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await waitFor(() => expect(document.querySelector('[data-chat-welcome]')).not.toBeNull());
    const field = document.querySelector<HTMLTextAreaElement>('textarea[name=message]')!;
    await act(async () => {
      field.value = 'again';
      fireEvent.input(field);
      fireEvent.keyDown(field, { key: 'Enter' });
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() =>
      expect(document.querySelector('[role=log]')?.textContent).toContain('chatbot.blocked.text')
    );
    const after = document.querySelector<HTMLTextAreaElement>('textarea[name=message]')!;
    expect(after.disabled).toBe(true);
    expect(after.getAttribute('placeholder')).toBe('chatbot.typeClosed');
    expect(router).toHaveBeenCalledTimes(1);
    view.unmount();
  }, 10000);

  it('a menu shown twice: « Change answer » on the first copy marks that copy, the second stays open', async () => {
    setPhone(false);
    const twice: ChatTenant = {
      ...twoWays,
      tree: {
        ...twoWays.tree,
        nodes: { ...twoWays.tree.nodes, pro: { kind: 'message', text: { key: 'pro' }, next: 'menu' } },
      },
    };
    const view = render(
      <ChatWidget tenant={twice} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    await clickLog('yes');
    const toolbars = () => [...document.querySelectorAll('[role=log] [role=toolbar]')];
    // The root again (« Anything else? »): its second copy open, the first folded to « yes ».
    await waitFor(() => expect(toolbars()).toHaveLength(1));
    await act(async () => {
      fireEvent.click(logButton('chatbot.changeAnswer')!);
    });
    expect(toolbars()).toHaveLength(2);
    await act(async () => {
      fireEvent.click([...toolbars()[0]!.querySelectorAll('button')].find((b) => b.textContent === 'no')!);
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    // The first copy folded to its new answer; the second copy is untouched, still open.
    const log = document.querySelector('[role=log]')!;
    expect(log.textContent).toContain('nochatbot.pickedchatbot.changeAnswer');
    expect(log.textContent!.match(/chatbot\.picked/g)).toHaveLength(1);
    expect(toolbars().map((row) => row.textContent)).toEqual(['yesnomaybe']);
    view.unmount();
  }, 10000);

  for (const stored of [false, true]) {
    it(`while the conversation opens, only the typing dots; then ${stored ? 'the resumed transcript' : 'the welcome'}, no layout in between`, async () => {
      setPhone(false);
      let resolve: (found: ChatResume | null) => void = () => {};
      const view = render(
        <ChatWidget
          tenant={tenant}
          facts={{ signedIn: false }}
          title={{ key: 't' }}
          launcherLabel={{ key: 'l' }}
          avatar={() => null}
          conversation={{ open: () => new Promise((r) => (resolve = r)) }}
          defaultOpen
        />
      );
      const log = () => document.querySelector('[role=log]');
      await waitFor(() => expect(log()).not.toBeNull());
      // Nothing starts while it opens: neither layout, only the dots.
      await settle(150);
      expect(document.querySelector('[data-chat-welcome]')).toBeNull();
      expect(log()!.querySelectorAll('article')).toHaveLength(0);
      expect(log()!.querySelector('[aria-label="chatbot.status.typing"]')).not.toBeNull();
      await act(async () => {
        resolve(stored ? resumed() : null);
        await new Promise((r) => setTimeout(r, 50));
      });
      if (stored) {
        expect(document.querySelector('[data-chat-welcome]')).toBeNull();
        expect(log()!.textContent).toContain('bye');
        // Resumed, not restarted: the welcome menu is not said again.
        expect(log()!.querySelectorAll('article')).toHaveLength(2);
      } else {
        await waitFor(() => expect(document.querySelector('[data-chat-welcome]')).not.toBeNull());
      }
      expect(log()!.querySelector('[aria-label="chatbot.status.typing"]')).toBeNull();
      view.unmount();
    }, 10000);
  }

  it('a typed message also leaves the welcome; a returning visitor sees the transcript', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: true }}
        router={async () => ({ target: CHAT_ROUTE.UNCLEAR, confidence: 0.9 })}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await waitFor(() => expect(document.querySelector('[data-chat-welcome]')).not.toBeNull());
    const field = document.querySelector<HTMLTextAreaElement>('textarea[name=message]')!;
    await act(async () => {
      field.value = 'hello';
      fireEvent.input(field);
      fireEvent.keyDown(field, { key: 'Enter' });
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('hello'));
    expect(document.querySelector('[data-chat-welcome]')).toBeNull();
    view.unmount();
    act(() => closeOverlays());
    // A returning visitor: another page load (the store's engine is per page, not per mount).
    await act(() => resetChatbotStore());

    const returning = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        conversation={{ open: async () => resumed() }}
        defaultOpen
      />
    );
    await waitFor(() => expect(document.querySelector('[role=log]')?.textContent).toContain('bye'));
    expect(document.querySelector('[data-chat-welcome]')).toBeNull();
    returning.unmount();
  }, 10000);
});

describe('ChatWidget « New conversation »', () => {
  const newButton = () =>
    document.querySelector<HTMLButtonElement>('[role=dialog] header button[aria-label="chatbot.newConversation"]');

  it('disabled until the visitor acts; then saves first (onNewConversation), restarts, keeps the turns', async () => {
    setPhone(false);
    const order: string[] = [];
    const turns: ChatTurnRecord[] = [];
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        onTurn={(turn) => {
          turns.push(turn);
          order.push(`turn ${turn.seq}`);
        }}
        onNewConversation={async () => {
          order.push('saved');
        }}
        defaultOpen
      />
    );
    await waitFor(() => expect(logButton('a')).toBeDefined());
    // The welcome only: nothing to restart.
    expect(newButton()!.disabled).toBe(true);
    await act(async () => {
      fireEvent.click(logButton('a')!);
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(newButton()!.disabled).toBe(false));
    const before = turns[0]!.conversationId;
    const kept = turns.length;
    order.length = 0;
    await act(async () => {
      fireEvent.click(newButton()!);
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(order).toEqual(['saved', 'turn 1']);
    expect(turns[kept]!.input).toBeUndefined();
    expect(turns.slice(0, kept).every((turn) => turn.conversationId === before)).toBe(true);
    expect(turns[kept]!.conversationId).not.toBe(before);
    // A new conversation: the welcome again, nothing to restart, focus back in the panel.
    await waitFor(() => expect(document.querySelector('[data-chat-welcome]')).not.toBeNull());
    expect(newButton()!.disabled).toBe(true);
    expect(document.querySelector('[role=dialog]')!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(newButton());
    view.unmount();
  }, 10000);

  it('a resumed conversation is something to restart: New clears it from view, the welcome starts', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        conversation={{ open: async () => resumed() }}
        defaultOpen
      />
    );
    await waitFor(() => expect(document.querySelector('[role=log]')!.textContent).toContain('bye'));
    await waitFor(() => expect(newButton()!.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(newButton()!);
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(document.querySelector('[data-chat-welcome]')).not.toBeNull());
    expect(document.querySelector('[role=log]')!.textContent).not.toContain('bye');
    view.unmount();
  }, 10000);

  it('disabled while the conversation opens', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        conversation={{ open: () => new Promise(() => {}) }}
        defaultOpen
      />
    );
    await waitFor(() => expect(newButton()).not.toBeNull());
    await settle(150);
    expect(newButton()!.disabled).toBe(true);
    view.unmount();
  }, 10000);

  it('a failed save step is reported and the conversation does not restart', async () => {
    setPhone(false);
    const onError = vi.fn();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        onNewConversation={() => Promise.reject(new Error('flush failed'))}
        onError={onError}
        defaultOpen
      />
    );
    await waitFor(() => expect(logButton('a')).toBeDefined());
    await act(async () => {
      fireEvent.click(logButton('a')!);
      await new Promise((r) => setTimeout(r, 100));
    });
    await waitFor(() => expect(newButton()!.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(newButton()!);
      await new Promise((r) => setTimeout(r, 50));
    });
    errorSpy.mockRestore();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'flush failed' }));
    expect(document.querySelector('[data-chat-welcome]')).toBeNull();
    view.unmount();
  }, 10000);
});

describe('ChatWidget History (past conversations)', () => {
  const header = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[role=dialog] header button[aria-label="${label}"]`);
  const field = () => document.querySelector<HTMLTextAreaElement>('textarea[name=message]')!;
  const old = '2026-11-01T10:00:00.000Z';
  const rows: ChatConversationSummary[] = [
    // The current conversation: left out.
    { conversationId: 'stored', startedAt: old, lastAt: old, audience: 'public', opening: { type: 'text', text: { key: 'a' } } },
    ...Array.from({ length: 6 }, (_, i): ChatConversationSummary => ({
      conversationId: `old${i}`,
      startedAt: old,
      lastAt: old,
      audience: null,
      opening: { type: 'userText', value: `typed ${i}` },
    })),
  ];

  it('no History button without `history`', async () => {
    setPhone(false);
    const view = render(
      <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    await waitFor(() => expect(header('chatbot.close')).not.toBeNull());
    expect(header('chatbot.history.open')).toBeNull();
    view.unmount();
  }, 10000);

  it('lists the past ones (current left out, at most 5), opens one read-only, rates it, comes back', async () => {
    setPhone(false);
    const turns: ChatTurnRecord[] = [];
    const list = vi.fn(async () => rows);
    const read = vi.fn(async (id: string) => {
      const found = resumed(id);
      return 'conversation' in found ? found.conversation.messages : [];
    });
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        conversation={{ open: async () => resumed() }}
        history={{ list, read }}
        onTurn={(turn) => void turns.push(turn)}
        defaultOpen
      />
    );
    const log = () => document.querySelector('[role=log]')!;
    await waitFor(() => expect(log().textContent).toContain('bye'));
    await act(async () => {
      fireEvent.click(header('chatbot.history.open')!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(list).toHaveBeenCalledTimes(1);
    expect(log().textContent).toContain('chatbot.history.title');
    const shown = [...log().querySelectorAll('li button')].map((b) => b.textContent);
    expect(shown).toHaveLength(5);
    expect(shown.every((text, i) => text!.endsWith(`typed ${i}`))).toBe(true);
    // Read-only while History shows; a back arrow at the header's start.
    expect(field().disabled).toBe(true);
    expect(field().placeholder).toBe('chatbot.history.readOnly');
    expect(header('chatbot.history.back')).not.toBeNull();

    await act(async () => {
      fireEvent.click(log().querySelectorAll('li button')[1]!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(read).toHaveBeenCalledWith('old1');
    expect(log().textContent).toContain('bye');
    // Menus locked: the folded pick has no « Change answer » that works.
    const change = logButton('chatbot.changeAnswer');
    expect(change === undefined || change.disabled).toBe(true);
    expect(field().disabled).toBe(true);
    const before = turns.length;
    await act(async () => {
      fireEvent.click(log().querySelectorAll<HTMLButtonElement>('button[aria-label="chatbot.rating.down"]')[0]!);
    });
    expect(turns.slice(before)).toEqual([
      expect.objectContaining({ conversationId: 'stored', actor: 'user', input: { rating: 'down', ratedSeq: 1, ratedConversationId: 'old1' } }),
    ]);
    expect(log().querySelectorAll('button[aria-label="chatbot.rating.down"]')[0]!.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      fireEvent.click(header('chatbot.history.back')!);
    });
    expect(header('chatbot.history.back')).toBeNull();
    expect(log().textContent).not.toContain('chatbot.history.title');
    expect(read).toHaveBeenCalledTimes(1);
    view.unmount();
  }, 10000);

  it('empty and failed lists say so', async () => {
    setPhone(false);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail = false;
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        history={{
          list: async () => {
            if (fail) throw new Error('read failed');
            return rows.slice(0, 0);
          },
          read: async () => [],
        }}
        defaultOpen
      />
    );
    const log = () => document.querySelector('[role=log]')!;
    await waitFor(() => expect(header('chatbot.history.open')!.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(header('chatbot.history.open')!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(log().textContent).toContain('chatbot.history.empty');
    fail = true;
    await act(async () => {
      fireEvent.click(header('chatbot.history.back')!);
    });
    await act(async () => {
      fireEvent.click(header('chatbot.history.open')!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(log().textContent).toContain('chatbot.history.failed');
    errors.mockRestore();
    view.unmount();
  }, 10000);
});

describe('ChatWidget with a launcher mounted elsewhere (launcher={false})', () => {
  it('renders no launcher; hands busy and the teaser to the store, and clears them on unmount', async () => {
    const view = render(
      <ChatWidget
        tenant={tenant}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcher={false}
        busy
        teaser={{ text: { key: 'teaser' }, delayMs: 0, start: 'prompt' }}
      />
    );
    await settle(50);
    expect(document.querySelector('[data-chatbot-launcher]')).toBeNull();
    const state = useChatbotStore.getState();
    expect(state.busy).toBe(true);
    expect(state.teaser?.text).toBe('teaser');
    view.unmount();
    expect(useChatbotStore.getState().busy).toBe(false);
    expect(useChatbotStore.getState().teaser).toBeNull();
    setChatbot({ busy: false, teaser: null });
  });
});
