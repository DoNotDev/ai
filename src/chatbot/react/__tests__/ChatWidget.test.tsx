// @vitest-environment happy-dom
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatTenant, ChatTurnContext, ChatTurnRecord } from '@donotdev/core';
import { useOverlayStore } from '@donotdev/core';

import { ChatWidget } from '../ChatWidget';
import { setChatbotLauncher, useChatbotStore } from '../../useChatbot';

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
    roots: [{ node: 'menu' }],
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
      fallback: { kind: 'message', text: { key: 'f' } },
      prompt: { kind: 'prompt', text: { key: 'describe' }, answer: 'about', placeholder: { key: 'example' }, maxLength: 40, next: 'bye' },
      form: {
        kind: 'ask',
        text: { key: 'tell' },
        fields: [{ id: 'about', kind: 'text', label: { key: 'about' }, maxLength: 50 }],
        submit: { key: 'go' },
        next: 'bye',
      },
    },
    freeText: { when: { fact: 'signedIn', op: 'truthy' }, maxLength: 100, fallback: 'fallback' },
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

afterEach(() => {
  act(() => closeOverlays());
});

describe('ChatWidget', () => {
  for (const signedIn of [false, true]) {
    it(`opens and renders the conversation (typing ${signedIn ? 'on' : 'off'})`, async () => {
      available.mockClear();
      const view = render(
        <ChatWidget
          tenant={tenant}
          facts={{ signedIn }}
          router={async () => ({ target: null })}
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
        router={async () => ({ target: null })}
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
      tree: { version: 1, roots: [{ node: 'res' }], nodes: { res: { kind: 'resolve', resolver: 'find', level: 'L3', onError: 'res' } } },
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
        teaser={{ text: { key: 'teaser' }, delayMs: 10, start: 'form' }}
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
    expect(log?.textContent).toContain('tell');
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

  it('typing bar: a pill and one round button (mic when empty, send with text); always there, disabled while a form is open', async () => {
    setPhone(false);
    const formFirst: ChatTenant = { ...tenant, tree: { ...tenant.tree, roots: [{ node: 'form' }] } };
    for (const [tree, composer] of [[tenant, true], [formFirst, false]] as const) {
      const view = render(
        <ChatWidget
          tenant={tree}
          facts={{ signedIn: true }}
          router={async () => ({ target: null })}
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

  it('a prompt node opens the typing field even for a visitor who cannot type freely, with its placeholder and limit', async () => {
    setPhone(false);
    const promptFirst: ChatTenant = { ...tenant, tree: { ...tenant.tree, roots: [{ node: 'prompt' }] } };
    const view = render(
      <ChatWidget
        tenant={promptFirst}
        facts={{ signedIn: false }}
        title={{ key: 't' }}
        launcherLabel={{ key: 'l' }}
        avatar={() => null}
        defaultOpen
      />
    );
    await settle(100);
    const field = document.querySelector<HTMLTextAreaElement>('textarea[name=message]');
    expect(field?.getAttribute('placeholder')).toBe('example');
    expect(field?.maxLength).toBe(40);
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
    // Answered: typing closes (the bar stays, disabled).
    expect(document.querySelector<HTMLTextAreaElement>('textarea[name=message]')?.disabled).toBe(true);
    // The field closed under the focus: the log takes it, not the panel frame.
    expect(document.activeElement?.getAttribute('role')).toBe('log');
    view.unmount();
  }, 10000);

  for (const phone of [true, false]) {
    it(`header: Download, Close as two icon buttons, no overflow menu (${phone ? 'phone' : 'wide'})`, async () => {
      setPhone(phone);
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
      const header = document.querySelector('[role=dialog] header');
      const labels = [...(header?.querySelectorAll('button') ?? [])].map((b) => b.getAttribute('aria-label'));
      expect(labels).toEqual(['chatbot.transcript.download', 'chatbot.close']);
      act(() => closeOverlays());
      view.unmount();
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

  it('wide screens: the panel closes when focus moves back into the page; the launcher is a bottom Floating', async () => {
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
    await act(async () => {
      page.focus();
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

  describe('end rating: a bot message with three reply buttons; the comment after a poor score', () => {
    /** Opens the widget, reaches the end of the conversation (choice "a" -> bye). */
    async function reachEnd(turns: ChatTurnRecord[], probe: ChatTenant = tenant) {
      setPhone(false);
      window.sessionStorage.clear();
      const view = render(
        <ChatWidget
          tenant={probe}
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
      const choice = [...document.querySelectorAll('button')].find((b) => b.textContent === 'a');
      await act(async () => {
        fireEvent.click(choice!);
        await new Promise((r) => setTimeout(r, 100));
      });
      return view;
    }
    const button = (ends: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find((b) =>
        (b.textContent ?? '').endsWith(ends)
      );
    const click = (ends: string) =>
      act(async () => {
        fireEvent.click(button(ends)!);
        await new Promise((r) => setTimeout(r, 30));
      });
    const csatTurns = (turns: ChatTurnRecord[]) => turns.flatMap((t) => (t.input?.csat ? [t.input.csat] : []));
    const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[name=message]');
    const log = () => document.querySelector('[role=log]')?.textContent ?? '';

    it('poor score: the bot asks what went wrong; the next typed message is the comment; thanks; the chat stays open', async () => {
      const turns: ChatTurnRecord[] = [];
      const view = await reachEnd(turns);
      expect(log()).toContain('csat.question');
      expect(['csat.scores.1', 'csat.scores.2', 'csat.scores.3'].map((k) => button(k) !== undefined)).toEqual([true, true, true]);
      expect(composer()?.disabled).toBe(true);
      await click('csat.scores.1');
      expect(csatTurns(turns)).toEqual([{ score: 1 }]);
      expect(button('csat.scores.2')).toBeUndefined();
      expect(log()).toContain('csat.commentQuestion');
      const field = composer();
      expect(field).not.toBeNull();
      expect(field!.getAttribute('aria-label')).toBe('chatbot.csat.comment');
      expect(field!.maxLength).toBe(500);
      expect(document.activeElement).toBe(field);
      expect(button('chatbot.csat.skip')).toBeDefined();
      await act(async () => {
        field!.value = '  Wrong product  ';
        fireEvent.input(field!);
        fireEvent.keyDown(field!, { key: 'Enter' });
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(csatTurns(turns)).toEqual([{ score: 1 }, { score: 1, comment: 'Wrong product' }]);
      expect(log()).toContain('Wrong product');
      // A comment: thanks for the feedback (not for the score).
      expect(log()).toContain('csat.commentThanks');
      expect(composer()?.disabled).toBe(true);
      expect(composer()?.getAttribute('placeholder')).toBe('chatbot.typeEnded');
      expect(button('chatbot.csat.skip')).toBeUndefined();
      expect(useOverlayStore.getState().isChatOpen).toBe(true);
      view.unmount();
    }, 10000);

    // Regression (UAT 2026-12-01 N1): a guest tree has no freeText; the comment's send left typing
    // open while the bot ran, outside the comment step, and the composer threw on render
    // ("typing is open outside a prompt node…"): the whole page crashed.
    it('poor score comment works on a tree without freeText (guest audience): no throw, stored, thanks', async () => {
      const guestOnly: ChatTenant = {
        ...tenant,
        tree: { version: tenant.tree.version, roots: tenant.tree.roots, nodes: tenant.tree.nodes },
      };
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const turns: ChatTurnRecord[] = [];
      const view = await reachEnd(turns, guestOnly);
      await click('csat.scores.1');
      await waitFor(() => expect(composer()?.getAttribute('aria-label')).toBe('chatbot.csat.comment'));
      const field = composer()!;
      await act(async () => {
        field.value = 'Too slow';
        fireEvent.input(field);
        fireEvent.keyDown(field, { key: 'Enter' });
      });
      await waitFor(() => expect(log()).toContain('csat.commentThanks'));
      expect(csatTurns(turns)).toEqual([{ score: 1 }, { score: 1, comment: 'Too slow' }]);
      expect(composer()?.disabled).toBe(true);
      expect(errors.mock.calls.flat().join(' ')).not.toContain('has no freeText');
      errors.mockRestore();
      view.unmount();
    }, 10000);

    it('good score: thanks, no comment asked', async () => {
      const turns: ChatTurnRecord[] = [];
      const view = await reachEnd(turns);
      await click('csat.scores.3');
      expect(csatTurns(turns)).toEqual([{ score: 3 }]);
      expect(log()).toContain('csat.thanks');
      expect(log()).not.toContain('csat.commentQuestion');
      expect(composer()?.disabled).toBe(true);
      view.unmount();
    }, 10000);

    it('skip after a poor score: thanks, no comment stored; the new conversation starts clean', async () => {
      const turns: ChatTurnRecord[] = [];
      const view = await reachEnd(turns);
      await click('csat.scores.2');
      await click('chatbot.csat.skip');
      expect(csatTurns(turns)).toEqual([{ score: 2 }]);
      expect(log()).toContain('csat.thanks');
      expect(composer()?.disabled).toBe(true);
      // No restart mid-conversation; once it is over, "new conversation" starts a clean one.
      expect(document.querySelector('button[aria-label="chatbot.restart"]')).toBeNull();
      await act(async () => {
        const fresh = [...document.querySelectorAll<HTMLButtonElement>('[role=log] button')].find(
          (b) => b.textContent === 'chatbot.newConversation'
        );
        fireEvent.click(fresh!);
        await new Promise((r) => setTimeout(r, 100));
      });
      expect(log()).not.toContain('csat.');
      view.unmount();
    }, 10000);

    it('the visitor bubble shows its time and ticks (clock until saved, then two once answered)', async () => {
      const turns: ChatTurnRecord[] = [];
      const view = await reachEnd(turns);
      const visitor = document.querySelector('[role=log] article[data-actor=user]');
      expect(visitor?.querySelector('time')?.textContent).not.toBe('');
      // onTurn returned nothing: saved at once; the bot answered.
      expect(visitor?.textContent).toContain('chatbot.ticks.answered');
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
            choices: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: { key: id }, next: 'bye' })),
          },
        },
      },
    };
    const view = render(
      <ChatWidget tenant={wide} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} defaultOpen />
    );
    await settle(100);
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
    expect(document.querySelector('[role=log] article[data-actor=user]')?.textContent).toContain('c');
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
    const openAndWait = async () => {
      act(() => useOverlayStore.getState().openChat());
      await waitFor(() => expect(log()?.querySelectorAll('article').length).toBeGreaterThan(0));
    };

    it('opens on the latest message, reopening included (no scroll-to-bottom button)', async () => {
      setup();
      setPhone(false);
      const view = render(
        <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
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
        <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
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

    // Regression (UAT 2026-12-01 N5 / C3): the event of the log's own scroll to the bottom arrived
    // after more content (the follow-up menu under result cards) was added: not at the bottom any
    // more, it unpinned the log, and the last menu stayed under the typing bar.
    it('stays pinned when its own scroll event lands after content grew; only a scroll up unpins', async () => {
      setup();
      setPhone(false);
      const view = render(
        <ChatWidget tenant={tenant} facts={{ signedIn: false }} title={{ key: 't' }} launcherLabel={{ key: 'l' }} avatar={() => null} />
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
    const reply = () => [...document.querySelectorAll<HTMLElement>('[role=log] button')].find((b) => b.textContent === 'a');
    await waitFor(() => expect(reply()).toBeDefined());
    const bubble = reply()!.closest('[role=group]')!.parentElement!;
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
    const reply = () => [...document.querySelectorAll<HTMLElement>('[role=log] button')].find((b) => b.textContent === 'a');
    await waitFor(() => expect(reply()).toBeDefined());
    const group = reply()!.closest('[role=group]')!;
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
    await waitFor(() => expect(document.querySelector('[role=log] article[data-actor=user]')).not.toBeNull());
    expect(document.querySelector('[role=tooltip]')).toBeNull();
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
        teaser={{ text: { key: 'teaser' }, delayMs: 0, start: 'form' }}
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
    setChatbotLauncher({ busy: false, teaser: null });
  });
});
