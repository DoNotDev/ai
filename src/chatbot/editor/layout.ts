// packages/features/ai/src/chatbot/editor/layout.ts

/**
 * @fileoverview Chat tree layout
 * @description Deterministic layered layout of a decision tree for the editor canvas: layer =
 * breadth-first depth from the welcome steps (level order, lowest first), nodes of a layer side by side in discovery
 * order, layers stacked top to bottom. Back edges and cycles are fine (a node keeps the depth it
 * was first reached at). Nodes no welcome step reaches come last, one layered block per unreached start.
 * Pure: same tree, same positions. No React Flow import.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { CHAT_AUDIENCES } from '@donotdev/core';
import type { ChatNode, ChatTree } from '@donotdev/core';

/** One outgoing link of a node: its target and which part of the node points there. */
export interface ChatNodeLink {
  target: string;
  /** `next`, `onError` or `choice:<choiceId>`. */
  via: string;
}

/**
 * Outgoing links of a node, in display order (choices, then next, then onError). Empty targets
 * (a new node not wired yet) are skipped.
 *
 * @param node - Node
 * @returns Links
 */
export function getNodeLinks(node: ChatNode): ChatNodeLink[] {
  const links: ChatNodeLink[] = [];
  const add = (target: string | undefined, via: string) => {
    if (target) links.push({ target, via });
  };
  if (node.kind === 'menu') {
    for (const choice of node.choices) add(choice.next, `choice:${choice.id}`);
    return links;
  }
  if (node.kind === 'propose') {
    add(node.noneNext, 'noneNext');
    add(node.onError, 'onError');
    return links;
  }
  add(node.next, 'next');
  if (node.kind === 'resolve' || node.kind === 'generate') add(node.onError, 'onError');
  return links;
}

/** Canvas position of a node (top-start corner, canvas units). */
export interface ChatNodePosition {
  x: number;
  y: number;
}

/** Layout of a tree. */
export interface ChatTreeLayout {
  positions: Record<string, ChatNodePosition>;
  /** Layer of each node (0 = welcome steps; unreached blocks restart at 0 below). */
  depth: Record<string, number>;
}

/** Spacing options, in canvas units (React Flow coordinates, scaled by its zoom). */
export interface ChatTreeLayoutOptions {
  /** Width reserved per node. Default 320. */
  nodeWidth?: number;
  /** Space between nodes of a layer and between layers. Default 64. */
  gap?: number;
  /** Height of a node (measured, or estimated). Default: 120 + 40 per choice. */
  nodeHeight?: (node: ChatNode, nodeId: string) => number;
  /** `rtl`: layers fill from the end side (x mirrored). Default `ltr`. */
  direction?: 'ltr' | 'rtl';
}

const DEFAULT_NODE_WIDTH = 320;
const DEFAULT_GAP = 64;

/**
 * Estimated height of a drawn node before it is measured: 120 + 40 per button.
 *
 * @param node - Node
 * @returns Height in canvas units
 */
export const estimateChatNodeHeight = (node: ChatNode): number =>
  120 + (node.kind === 'menu' ? node.choices.length * 40 : 0);

/**
 * Lays a tree out in layers.
 *
 * @param tree - Tree
 * @param options - Spacing
 * @returns Positions and depths of every node
 */
export function layoutChatTree(
  tree: ChatTree,
  options: ChatTreeLayoutOptions = {}
): ChatTreeLayout {
  const nodeWidth = options.nodeWidth ?? DEFAULT_NODE_WIDTH;
  const gap = options.gap ?? DEFAULT_GAP;
  const nodeHeight = options.nodeHeight ?? estimateChatNodeHeight;
  const sign = options.direction === 'rtl' ? -1 : 1;
  const has = (id: string) => Object.hasOwn(tree.nodes, id);

  const depth: Record<string, number> = {};
  const positions: Record<string, ChatNodePosition> = {};
  let top = 0;

  /** Breadth-first from `starts`; lays the reached block out below `top`. */
  const placeBlock = (starts: readonly string[]) => {
    const layers: string[][] = [];
    let frontier = starts.filter((id) => has(id) && depth[id] === undefined);
    frontier = [...new Set(frontier)];
    frontier.forEach((id) => (depth[id] = 0));
    while (frontier.length > 0) {
      layers.push(frontier);
      const next: string[] = [];
      for (const id of frontier) {
        const node = tree.nodes[id];
        if (!node) continue;
        for (const { target } of getNodeLinks(node)) {
          if (has(target) && depth[target] === undefined) {
            depth[target] = layers.length;
            next.push(target);
          }
        }
      }
      frontier = next;
    }
    for (const layer of layers) {
      let height = 0;
      layer.forEach((id, index) => {
        positions[id] = { x: sign * index * (nodeWidth + gap), y: top };
        const node = tree.nodes[id];
        if (node) height = Math.max(height, nodeHeight(node, id));
      });
      top += height + gap;
    }
  };

  placeBlock([
    ...CHAT_AUDIENCES.flatMap((level) => tree.welcome[level] ?? []),
    ...(tree.intents ?? []).map((intent) => intent.next),
  ]);
  for (const id of Object.keys(tree.nodes)) {
    if (depth[id] === undefined) placeBlock([id]);
  }
  return { positions, depth };
}
