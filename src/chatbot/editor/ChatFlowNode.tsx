'use client';
// packages/features/ai/src/chatbot/editor/ChatFlowNode.tsx

/**
 * @fileoverview Chat tree canvas node
 * @description One step of the tree on the editor canvas: id, kind, start-point badges, its text
 * in the chosen language (with who sees each conditional line), each button with who sees it (a link handle per button), and the
 * validation problems of that step. All strings arrive translated in the node data.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { Handle, Position } from '@xyflow/react';
import type { Node, NodeProps } from '@xyflow/react';

import { Badge, Card, Stack, Text } from '@donotdev/components';
import type { ChatNodeKind } from '@donotdev/core';

/** One button of a menu step, ready to draw. */
export interface ChatFlowChoice {
  id: string;
  /** Label in the chosen language. */
  label: string;
  /** Who sees it, in plain words. */
  audience: string;
  /** Whether it points to an existing step. */
  linked: boolean;
}

/** Data of a canvas node (all strings translated). */
export type ChatFlowNodeData = {
  nodeId: string;
  kind: ChatNodeKind;
  kindLabel: string;
  /** The levels it welcomes (`ChatTree.welcome`), translated. */
  welcomes: string[];
  /** The step's texts in the chosen language (missing ones already replaced by a notice). */
  lines: { text: string; missing: boolean; audience?: string }[];
  /** Action / lookup name and level, or the "waits for typing" note. */
  details: string[];
  choices: ChatFlowChoice[];
  /** Translated validation problems of this step. */
  issues: readonly string[];
  hasNext: boolean;
  hasOnError: boolean;
  /** Mirror handles for right-to-left languages. */
  rtl: boolean;
};

/** A canvas node of the chat tree. */
export type ChatFlowNodeType = Node<ChatFlowNodeData, 'chat'>;

const cardStyle = { inlineSize: 'var(--panel-width-md)' } as const;
const selectedStyle = {
  ...cardStyle,
  boxShadow: 'var(--shadow-focus)',
} as const;
const invalidStyle = {
  ...cardStyle,
  borderColor: 'var(--destructive)',
} as const;
const invalidSelectedStyle = {
  ...invalidStyle,
  boxShadow: 'var(--shadow-focus)',
} as const;
/** Choice rows carry their own handle on the end side. */
const rowStyle = { position: 'relative' } as const;

/**
 * Canvas node of one tree step (React Flow custom node, type `chat`).
 *
 * @param props - React Flow node props
 * @returns The node
 */
export function ChatFlowNode({ data, selected }: NodeProps<ChatFlowNodeType>) {
  const invalid = data.issues.length > 0;
  const style = invalid
    ? selected
      ? invalidSelectedStyle
      : invalidStyle
    : selected
      ? selectedStyle
      : cardStyle;
  const end = data.rtl ? Position.Left : Position.Right;
  const start = data.rtl ? Position.Right : Position.Left;

  return (
    <Card
      style={style}
      title={data.nodeId}
      subtitle={data.kindLabel}
      titleAs="div"
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Stack gap="tight">
        {data.welcomes.length > 0 && (
          <Stack direction="row" gap="tight" wrap="wrap">
            {data.welcomes.map((welcome) => (
              <Badge key={welcome} variant="primary" as="span">
                {welcome}
              </Badge>
            ))}
          </Stack>
        )}
        {data.lines.map((line, index) => (
          <Stack key={index} gap="none">
            <Text
              variant={line.missing ? 'muted' : undefined}
              italic={line.missing}
            >
              {line.text}
            </Text>
            {line.audience && (
              <Text level="small" variant="muted">
                {line.audience}
              </Text>
            )}
          </Stack>
        ))}
        {data.details.map((detail) => (
          <Text key={detail} level="small" variant="muted">
            {detail}
          </Text>
        ))}
        {data.choices.map((choice) => (
          <Stack key={choice.id} gap="none" style={rowStyle}>
            <Badge variant={choice.linked ? 'outline' : 'warning'} as="span">
              {choice.label}
            </Badge>
            <Text level="small" variant="muted">
              {choice.audience}
            </Text>
            <Handle
              id={`choice:${choice.id}`}
              type="source"
              position={end}
              isConnectable={false}
            />
          </Stack>
        ))}
        {data.issues.map((issue) => (
          <Text key={issue} level="small" variant="destructive" role="note">
            {issue}
          </Text>
        ))}
      </Stack>
      {data.hasNext && (
        <Handle
          id="next"
          type="source"
          position={Position.Bottom}
          isConnectable={false}
        />
      )}
      {data.hasOnError && (
        <Handle
          id="onError"
          type="source"
          position={start}
          isConnectable={false}
        />
      )}
    </Card>
  );
}
