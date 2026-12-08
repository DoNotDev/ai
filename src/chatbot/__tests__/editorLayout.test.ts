import { describe, expect, it } from 'vitest';
import type { ChatTree } from '@donotdev/core';

import { getNodeLinks, layoutChatTree } from '../editor/layout';

const t = (key: string) => ({ key });

const tree: ChatTree = {
  version: 1,
  welcome: { public: 'start' },
  nodes: {
    start: {
      kind: 'menu',
      choices: [
        { id: 'a', label: t('a'), next: 'a' },
        { id: 'b', label: t('b'), next: 'b' },
      ],
    },
    a: { kind: 'message', text: t('a'), next: 'start' }, // back edge (cycle)
    b: {
      kind: 'resolve',
      resolver: 'r',
      level: 'L2',
      next: 'end',
      onError: 'start',
    },
    end: { kind: 'message', text: t('end') },
    orphan: { kind: 'message', text: t('o'), next: 'orphanNext' },
    orphanNext: { kind: 'message', text: t('o2') },
  },
};

describe('layoutChatTree', () => {
  it('lists links in display order and skips empty targets', () => {
    expect(getNodeLinks(tree.nodes.b!)).toEqual([
      { target: 'end', via: 'next' },
      { target: 'start', via: 'onError' },
    ]);
    expect(
      getNodeLinks({ kind: 'prompt', answer: 'a', intent: t('i'), next: '' })
    ).toEqual([]);
    expect(getNodeLinks(tree.nodes.start!).map((link) => link.via)).toEqual([
      'choice:a',
      'choice:b',
    ]);
  });

  it('layers by breadth-first depth from the welcome steps, cycles included', () => {
    const { depth, positions } = layoutChatTree(tree, {
      nodeWidth: 100,
      gap: 10,
      nodeHeight: () => 50,
    });
    expect(depth).toMatchObject({ start: 0, a: 1, b: 1, end: 2 });
    expect(positions.start).toEqual({ x: 0, y: 0 });
    expect(positions.a).toEqual({ x: 0, y: 60 });
    expect(positions.b).toEqual({ x: 110, y: 60 });
    expect(positions.end).toEqual({ x: 0, y: 120 });
  });

  it('places nodes no root reaches below, in their own block', () => {
    const { depth, positions } = layoutChatTree(tree, {
      nodeWidth: 100,
      gap: 10,
      nodeHeight: () => 50,
    });
    expect(depth.orphan).toBe(0);
    expect(depth.orphanNext).toBe(1);
    expect(positions.orphan).toEqual({ x: 0, y: 180 });
    expect(positions.orphanNext).toEqual({ x: 0, y: 240 });
    expect(Object.keys(positions).sort()).toEqual(
      Object.keys(tree.nodes).sort()
    );
  });

  it('is deterministic and mirrors for right-to-left', () => {
    const first = layoutChatTree(tree);
    expect(
      layoutChatTree(JSON.parse(JSON.stringify(tree)) as ChatTree)
    ).toEqual(first);
    const rtl = layoutChatTree(tree, { direction: 'rtl' });
    expect(rtl.positions.b?.x).toBe(-(first.positions.b?.x ?? 0));
    expect(rtl.positions.b?.y).toBe(first.positions.b?.y);
  });

  it('uses the tallest node of a layer', () => {
    const { positions } = layoutChatTree(tree, {
      gap: 0,
      nodeHeight: (_node, id) => (id === 'b' ? 300 : 10),
    });
    expect(positions.end?.y).toBe(10 + 300);
  });
});
