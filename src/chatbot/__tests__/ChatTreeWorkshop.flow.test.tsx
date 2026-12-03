// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NodeChangeset } from '@xyflow/react';
import type { ReactFlow as ReactFlowType } from '@xyflow/react';
import { AppConfigContext } from '@donotdev/core';
import type {
  AppConfig,
  ChatHostContract,
  ChatTreeDocument,
} from '@donotdev/core';

import type { ChatWorkshopNodeType } from '../editor/ChatWorkshopNode';

// What the workshop hands React Flow on each render (the canvas itself is not drawn here), the
// fits it asks for, and the canvas size React Flow reports (its viewport store).
type FlowProps = ComponentProps<typeof ReactFlowType<ChatWorkshopNodeType>>;
const flow = vi.hoisted(() => ({
  props: null as unknown,
  fitView: null as unknown as ReturnType<typeof vi.fn>,
  pane: { width: 0, height: 0 },
}));
vi.mock('@xyflow/react', async (original) => {
  const actual = await original<typeof import('@xyflow/react')>();
  flow.fitView = vi.fn(async () => true);
  const instance = {
    fitView: (...args: unknown[]) => flow.fitView(...args),
    getZoom: () => 1,
    getIntersectingNodes: () => [],
  };
  return {
    ...actual,
    ReactFlow: (props: unknown) => {
      flow.props = props;
      return null;
    },
    useReactFlow: () => instance,
    useViewportStore: (select: (state: typeof flow.pane) => unknown) =>
      select(flow.pane),
  };
});
vi.mock('../storage', () => ({
  loadPublishedChatDocument: async () => null,
  loadChatDraft: async () => null,
  saveChatDraft: async () => {},
  publishChatDocument: async (document: ChatTreeDocument) => ({
    ...document,
    version: 1,
  }),
}));

import { ChatTreeEditor } from '../editor/ChatTreeEditor';
import { useChatTreeEditorStore } from '../editor/store';
import { addChatWorkshopCard, linkChatWorkshopGoTo } from '../editor/workshop';

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  cleanup();
  useChatTreeEditorStore.setState({
    base: null,
    draft: null,
    error: null,
    past: [],
    future: [],
  });
});

const contract: ChatHostContract = {
  facts: [],
  params: [],
  actions: [],
  lookups: [],
  cards: [],
};

function withBot(children: ReactNode) {
  const config: AppConfig = { ai: { chatbot: { bot: 'acme', contract } } };
  return (
    <AppConfigContext.Provider value={config}>
      {children}
    </AppConfigContext.Provider>
  );
}

const props = () => flow.props as FlowProps;
const startNode = () => props().nodes?.find((node) => node.id === 'start');

describe('workshop canvas and React Flow', () => {
  it('hands every measured size back on its node (an unmeasured controlled node stays hidden)', async () => {
    render(
      withBot(
        <ChatTreeEditor languages={['en']} workshop={{ business: 'Acme' }} />
      )
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(startNode()).toBeDefined();
    expect(startNode()?.measured).toBeUndefined();

    // React Flow measures the card in the browser and reports it.
    act(() => {
      props().onNodesChange?.(
        new NodeChangeset<ChatWorkshopNodeType>([
          {
            type: 'dimensions',
            id: 'start',
            dimensions: { width: 360, height: 140 },
          },
        ])
      );
    });
    expect(startNode()?.measured).toEqual({ width: 360, height: 140 });

    // It stays on the node through later renders (a new card, here).
    act(() => {
      useChatTreeEditorStore
        .getState()
        .edit((draft) =>
          addChatWorkshopCard(draft, 'start', 'child', 'card-1')
        );
    });
    expect(props().nodes?.map((node) => node.id)).toEqual(['start', 'card-1']);
    expect(startNode()?.measured).toEqual({ width: 360, height: 140 });
    // A new card has a size before React Flow measures it: drawn at once, its field focusable.
    const added = props().nodes?.find((node) => node.id === 'card-1');
    expect(added?.measured).toBeUndefined();
    expect(added?.initialWidth).toBe(360);
    expect(added?.initialHeight).toBeGreaterThan(0);
  });

  it('draws a line from each parent to its children and a dashed arrow for a GoTo', async () => {
    render(
      withBot(
        <ChatTreeEditor languages={['en']} workshop={{ business: 'Acme' }} />
      )
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    act(() => {
      const store = useChatTreeEditorStore.getState();
      store.edit((draft) =>
        addChatWorkshopCard(draft, 'start', 'child', 'card-1')
      );
      store.edit((draft) => linkChatWorkshopGoTo(draft, 'card-1', 'start'));
    });
    const edges = props().edges ?? [];
    expect(edges.map((edge) => [edge.id, edge.source, edge.target])).toEqual([
      ['tree|start>choice:card-1', 'start', 'start>choice:card-1'],
      ['jump|start>choice:card-1', 'start>choice:card-1', 'start'],
    ]);
    const jump = edges[1];
    expect(jump?.style?.strokeDasharray).toBeTruthy();
    expect(jump?.markerEnd).toEqual({ type: 'arrowclosed' });
  });

  it('refits on the canvas size React Flow reports, one card gap of margin on every side', async () => {
    const view = render(
      withBot(
        <ChatTreeEditor languages={['en']} workshop={{ business: 'Acme' }} />
      )
    );
    const frame = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    await frame();
    flow.fitView.mockClear();
    // The canvas was resized: React Flow reports its new size (after our resize handler ran).
    flow.pane = { width: 1400, height: 690 };
    view.rerender(
      withBot(
        <ChatTreeEditor languages={['en']} workshop={{ business: 'Acme' }} />
      )
    );
    await frame();
    expect(flow.fitView).toHaveBeenCalledWith({
      maxZoom: 1.25,
      padding: '24px',
    });
  });
});
