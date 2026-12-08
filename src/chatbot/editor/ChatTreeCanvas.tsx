'use client';
// packages/features/ai/src/chatbot/editor/ChatTreeCanvas.tsx

/**
 * @fileoverview Chat tree canvas
 * @description React Flow drawing of the whole draft: one node per step (`ChatFlowNode`), one edge
 * per link (button, next, on error), positions from the deterministic layered layout (measured
 * sizes once known). Read-only drawing: selecting a step (click, or Enter / Space on a focused
 * step) opens it in the edit panel; edits happen in the panel. Themed through React Flow's CSS
 * variables mapped to the theme tokens.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useState } from 'react';
import {
  Background,
  MarkerType,
  Panel,
  ReactFlow,
  useReactFlow,
} from '@xyflow/react';
import type { Edge, NodeChangeset } from '@xyflow/react';
import { Maximize, Minus, Plus } from 'lucide-react';

import { Button, Stack } from '@donotdev/components';
import { CHAT_AUDIENCES } from '@donotdev/core';
import type { ChatText, ChatTreeDocument } from '@donotdev/core';

import { getNodeTextUses } from '../document';
import { describeChatCondition } from './conditions';
import type { ChatEditorFact, ChatEditorTranslate } from './conditions';
import { ChatFlowNode } from './ChatFlowNode';
import type { ChatFlowNodeType } from './ChatFlowNode';
import { readChatText } from './helpers';
import type { ChatQuotedTextReader } from './helpers';
import { estimateChatNodeHeight, getNodeLinks, layoutChatTree } from './layout';

const nodeTypes = { chat: ChatFlowNode };

/** React Flow's look, from the theme tokens (its CSS variables; base stylesheet only). */
const flowStyle = {
  '--xy-background-color': 'var(--background)',
  '--xy-background-pattern-color': 'var(--border)',
  '--xy-edge-stroke': 'var(--muted-foreground)',
  '--xy-edge-stroke-selected': 'var(--primary)',
  '--xy-edge-stroke-width': 'var(--border-hairline)',
  '--xy-handle-background-color': 'var(--primary)',
  '--xy-node-color': 'var(--foreground)',
  '--xy-node-border': 'none',
  '--xy-node-border-selected': 'none',
  '--xy-selection-background-color':
    'color-mix(in oklab, var(--primary) 10%, transparent)',
  '--xy-selection-border': 'var(--border-hairline) solid var(--primary)',
  '--xy-attribution-background-color': 'var(--background)',
  color: 'var(--foreground)',
} as const;

const labelStyle = {
  fill: 'var(--muted-foreground)',
  fontSize: 'var(--font-size-xs)',
} as const;
const labelBgStyle = { fill: 'var(--background)' } as const;
const errorEdgeStyle = { strokeDasharray: '4 4' } as const;
const marker = { type: MarkerType.ArrowClosed } as const;

/** Layout width per node: its token width (20rem) at the default root size, or the widest measured. */
const NODE_WIDTH = 320;

/** Measured size of a drawn node. */
interface MeasuredSize {
  width: number;
  height: number;
}

/** Props of {@link ChatTreeCanvas}. */
export interface ChatTreeCanvasProps {
  draft: ChatTreeDocument;
  language: string;
  selectedNodeId: string | null;
  onSelect: (nodeId: string | null) => void;
  /** Translated problems per node id. */
  issuesByNode: Readonly<Record<string, readonly string[]>>;
  facts: readonly ChatEditorFact[];
  t: ChatEditorTranslate;
  /** UI language (lists in condition sentences). */
  uiLanguage: string;
  readQuoted: ChatQuotedTextReader;
  rtl: boolean;
}

function ZoomControls({ t, rtl }: { t: ChatEditorTranslate; rtl: boolean }) {
  const flow = useReactFlow();
  return (
    <Panel position={rtl ? 'top-left' : 'top-right'}>
      <Stack
        direction="row"
        gap="tight"
        role="group"
        aria-label={t('chatbotEditor.flow.controls')}
      >
        <Button
          variant="outline"
          display="compact"
          icon={Plus}
          aria-label={t('chatbotEditor.zoomIn')}
          tooltip={t('chatbotEditor.zoomIn')}
          onClick={() => void flow.zoomIn()}
        />
        <Button
          variant="outline"
          display="compact"
          icon={Minus}
          aria-label={t('chatbotEditor.zoomOut')}
          tooltip={t('chatbotEditor.zoomOut')}
          onClick={() => void flow.zoomOut()}
        />
        <Button
          variant="outline"
          display="compact"
          icon={Maximize}
          aria-label={t('chatbotEditor.fitView')}
          tooltip={t('chatbotEditor.fitView')}
          onClick={() => void flow.fitView()}
        />
      </Stack>
    </Panel>
  );
}

/**
 * Canvas of the whole tree.
 *
 * @param props - Draft, language, selection, translated problems
 * @returns The canvas
 */
export function ChatTreeCanvas({
  draft,
  language,
  selectedNodeId,
  onSelect,
  issuesByNode,
  facts,
  t,
  uiLanguage,
  readQuoted,
  rtl,
}: ChatTreeCanvasProps) {
  const [measured, setMeasured] = useState<
    Readonly<Record<string, MeasuredSize>>
  >({});
  const tree = draft.tree;
  // Opens on the lowest level's welcome step at full size (readable); "Fit view" shows the whole tree.
  const start = CHAT_AUDIENCES.map((level) => tree.welcome[level]).find(
    (node) => node !== undefined
  );
  const initialView = start ? { nodes: [{ id: start }], maxZoom: 1 } : undefined;

  const textOf = (text: ChatText) =>
    readChatText(draft, language, text.key, readQuoted);
  const widest = Math.max(
    NODE_WIDTH,
    ...Object.values(measured).map((size) => size.width)
  );
  const layout = layoutChatTree(tree, {
    nodeWidth: widest,
    direction: rtl ? 'rtl' : 'ltr',
    nodeHeight: (node, id) =>
      measured[id]?.height ?? estimateChatNodeHeight(node),
  });

  const nodes: ChatFlowNodeType[] = Object.entries(tree.nodes).map(
    ([id, node]) => {
      const welcomes = CHAT_AUDIENCES.filter((level) => tree.welcome[level] === id).map(
        (level) =>
          t('chatbotEditor.references.welcome', {
            level: t(`chatbotEntities.options.audience.${level}`),
          })
      );
      const lines = getNodeTextUses(id, node)
        .filter((use) => use.role === 'text' || use.role === 'pending')
        .map((use) => {
          const text = textOf(use.text);
          const audience = use.text.when
            ? {
                audience: t('chatbotEditor.shownTo', {
                  audience: describeChatCondition(
                    use.text.when,
                    facts,
                    t,
                    uiLanguage
                  ),
                }),
              }
            : {};
          return text
            ? { text, missing: false, ...audience }
            : {
                text: t('chatbotEditor.missingText'),
                missing: true,
                ...audience,
              };
        });
      const details: string[] = [];
      if (node.kind === 'action')
        details.push(t('chatbotEditor.node.actionIs', { name: node.action }));
      if (node.kind === 'propose')
        details.push(t('chatbotEditor.node.sourceIs', { name: node.source }));
      if (node.kind === 'generate')
        details.push(t('chatbotEditor.node.tierIs', { tier: t(`chatbotEditor.tier.${node.tier}`) }));
      if (node.kind === 'resolve') {
        details.push(
          t('chatbotEditor.node.resolverIs', {
            name: node.resolver,
            level: node.level,
          })
        );
      }
      const links = getNodeLinks(node);
      const has = (target: string) => Object.hasOwn(tree.nodes, target);
      const size = measured[id];
      return {
        id,
        type: 'chat',
        position: layout.positions[id] ?? { x: 0, y: 0 },
        selected: id === selectedNodeId,
        draggable: false,
        connectable: false,
        ...(size ? { measured: size } : {}),
        data: {
          nodeId: id,
          kind: node.kind,
          kindLabel: t(`chatbotEditor.kind.${node.kind}`),
          welcomes,
          lines,
          details,
          choices:
            node.kind === 'menu'
              ? node.choices.map((choice) => ({
                  id: choice.id,
                  // The hand-over reply has no label of its own: the hand-over button's title.
                  label: choice.label
                    ? textOf(choice.label) || t('chatbotEditor.missingText')
                    : t('chatbotEditor.replies.contactButton'),
                  audience: describeChatCondition(
                    choice.when,
                    facts,
                    t,
                    uiLanguage
                  ),
                  linked: has(choice.next),
                }))
              : [],
          issues: issuesByNode[id] ?? [],
          hasNext: links.some((link) => link.via === 'next'),
          hasOnError: links.some((link) => link.via === 'onError'),
          rtl,
        },
      };
    }
  );

  const edges: Edge[] = [];
  for (const [id, node] of Object.entries(tree.nodes)) {
    for (const link of getNodeLinks(node)) {
      if (!Object.hasOwn(tree.nodes, link.target)) continue;
      const onError = link.via === 'onError';
      edges.push({
        id: `${id}|${link.via}`,
        source: id,
        sourceHandle: link.via,
        target: link.target,
        markerEnd: marker,
        selectable: false,
        ...(onError
          ? {
              label: t('chatbotEditor.onError'),
              labelStyle,
              labelBgStyle,
              style: errorEdgeStyle,
            }
          : {}),
      });
    }
  }

  const onNodesChange = (changes: NodeChangeset<ChatFlowNodeType>) => {
    const sizes = changes
      .getByType('dimensions')
      .filter((change) => change.dimensions !== undefined);
    if (sizes.length > 0) {
      setMeasured((current) => {
        const next = { ...current };
        for (const change of sizes) {
          if (change.dimensions) next[change.id] = change.dimensions;
        }
        return next;
      });
    }
    const selects = changes.getByType('select');
    const picked = selects.find((change) => change.selected);
    if (picked) onSelect(picked.id);
    else if (selects.length > 0) onSelect(null);
  };

  return (
    <ReactFlow<ChatFlowNodeType>
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onPaneClick={() => onSelect(null)}
      nodesDraggable={false}
      nodesConnectable={false}
      deleteKeyCode={null}
      fitView
      fitViewOptions={initialView}
      minZoom={0.1}
      style={flowStyle}
      aria-label={t('chatbotEditor.canvasLabel')}
      ariaLabelConfig={{
        'node.a11yDescription.default': t('chatbotEditor.flow.nodeDescription'),
        'node.a11yDescription.keyboardDisabled': t(
          'chatbotEditor.flow.nodeDescription'
        ),
        'edge.a11yDescription.default': t('chatbotEditor.flow.edgeDescription'),
        'controls.ariaLabel': t('chatbotEditor.flow.controls'),
        'controls.zoomIn.ariaLabel': t('chatbotEditor.zoomIn'),
        'controls.zoomOut.ariaLabel': t('chatbotEditor.zoomOut'),
        'controls.fitView.ariaLabel': t('chatbotEditor.fitView'),
        'minimap.ariaLabel': t('chatbotEditor.flow.minimap'),
        'handle.ariaLabel': t('chatbotEditor.flow.handle'),
      }}
    >
      <Background />
      <ZoomControls t={t} rtl={rtl} />
    </ReactFlow>
  );
}
