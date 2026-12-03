'use client';
// packages/features/ai/src/chatbot/editor/ChatWorkshopNode.tsx

/**
 * @fileoverview Chat tree workshop card
 * @description One card of the workshop mind map (React Flow custom node, type `workshop`): its
 * kind badge in the kind's colour, its title in large type (a text field while typed on), a GoTo
 * card's target. All strings arrive translated in the node data. The text field is uncontrolled:
 * each keystroke reaches the workshop (stored once typing pauses), and so does the value when
 * typing stops (Enter, Tab, Esc, or leaving the field).
 *
 * @version 0.1.0
 * @since 0.3.14
 * @author AMBROISE PARK Consulting
 */

import { Handle, Position } from '@xyflow/react';
import type { Node, NodeProps } from '@xyflow/react';

import { Badge, Card, Stack, Text, Textarea } from '@donotdev/components';
import type { BadgeVariant } from '@donotdev/components';

import type { ChatWorkshopKind } from './workshop';

/** How a card is drawn: a workshop kind, a choice (no kind, children), to finish, another kind. */
export type ChatWorkshopLook =
  ChatWorkshopKind | 'choice' | 'toFinish' | 'other';

/** Data of a workshop card (all strings translated). */
export type ChatWorkshopNodeData = {
  look: ChatWorkshopLook;
  /** Kind badge text. */
  kindLabel: string;
  /** Title in the canvas language ('' = none yet). */
  title: string;
  /** Shown when there is no title. */
  untitled: string;
  /** Accessible name of the title field. */
  titleLabel: string;
  /** GoTo card: where it jumps (translated sentence). */
  jump?: string;
  selected: boolean;
  /** The title is being typed. */
  editing: boolean;
  /** Language of the title (field `lang`). */
  language: string;
  /** Each keystroke: the workshop stores the value once typing pauses. */
  onType: (value: string) => void;
  /** Typing stopped by leaving the field: the workshop stores the value. */
  onLeave: (value: string) => void;
  /** Mirror handles for right-to-left languages. */
  rtl: boolean;
};

/** A workshop card on the canvas. */
export type ChatWorkshopNodeType = Node<ChatWorkshopNodeData, 'workshop'>;

/** Theme colour and badge of each look. */
const LOOKS: Record<
  ChatWorkshopLook,
  { color: string; badge: BadgeVariant; dashed: boolean }
> = {
  goto: { color: 'var(--accent)', badge: 'accent', dashed: true },
  fixed: { color: 'var(--success)', badge: 'success', dashed: false },
  llm: { color: 'var(--primary)', badge: 'primary', dashed: false },
  exit: { color: 'var(--warning)', badge: 'warning', dashed: false },
  choice: { color: 'var(--border)', badge: 'outline', dashed: false },
  toFinish: { color: 'var(--muted-foreground)', badge: 'muted', dashed: true },
  other: { color: 'var(--secondary)', badge: 'secondary', dashed: false },
};

const cardStyleOf = (look: ChatWorkshopLook, selected: boolean) => {
  const { color, dashed } = LOOKS[look];
  return {
    inlineSize: 'var(--panel-width-md)',
    borderWidth: 'var(--border-width)',
    borderInlineStartWidth: 'var(--border-huge)',
    borderStyle: dashed ? 'dashed' : 'solid',
    borderColor: color,
    background: `color-mix(in oklab, ${color} 12%, var(--background))`,
    ...(selected ? { boxShadow: 'var(--shadow-focus)' } : {}),
  } as const;
};

/** Pre-computed card styles: look x selected. */
const CARD_STYLES = Object.fromEntries(
  (Object.keys(LOOKS) as ChatWorkshopLook[]).map((look) => [
    look,
    { idle: cardStyleOf(look, false), selected: cardStyleOf(look, true) },
  ])
) as Record<
  ChatWorkshopLook,
  {
    idle: ReturnType<typeof cardStyleOf>;
    selected: ReturnType<typeof cardStyleOf>;
  }
>;

// Titles never hyphenate (a business name cut in two reads wrong); long words still wrap.
const fieldStyle = {
  fontSize: 'var(--font-size-xl)',
  inlineSize: '100%',
  resize: 'none',
  hyphens: 'manual',
  overflowWrap: 'break-word',
} as const;
const titleStyle = { hyphens: 'manual', overflowWrap: 'break-word' } as const;
/** Handles only anchor the arrows: never shown, never dragged. */
const handleStyle = { opacity: 0 } as const;

/**
 * Canvas card of the workshop (React Flow custom node, type `workshop`).
 *
 * @param props - React Flow node props
 * @returns The card
 */
export function ChatWorkshopNode({ data }: NodeProps<ChatWorkshopNodeType>) {
  const styles = CARD_STYLES[data.look];
  const start = data.rtl ? Position.Right : Position.Left;
  const end = data.rtl ? Position.Left : Position.Right;
  return (
    <Card style={data.selected ? styles.selected : styles.idle}>
      <Handle
        type="target"
        position={start}
        isConnectable={false}
        style={handleStyle}
      />
      <Stack gap="tight">
        <Badge variant={LOOKS[data.look].badge} as="span">
          {data.kindLabel}
        </Badge>
        {data.editing ? (
          <Textarea
            className="nodrag nowheel"
            style={fieldStyle}
            rows={2}
            lang={data.language}
            aria-label={data.titleLabel}
            defaultValue={data.title}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => data.onType(event.currentTarget.value)}
            onBlur={(event) => data.onLeave(event.currentTarget.value)}
          />
        ) : (
          <Text
            level="h4"
            as="div"
            lang={data.language}
            variant={data.title ? undefined : 'muted'}
            italic={!data.title}
            style={titleStyle}
          >
            {data.title || data.untitled}
          </Text>
        )}
        {data.jump && (
          <Text level="small" variant="muted">
            {data.jump}
          </Text>
        )}
      </Stack>
      <Handle
        type="source"
        position={end}
        isConnectable={false}
        style={handleStyle}
      />
    </Card>
  );
}
