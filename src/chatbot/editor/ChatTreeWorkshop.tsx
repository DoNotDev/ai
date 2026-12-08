'use client';
// packages/features/ai/src/chatbot/editor/ChatTreeWorkshop.tsx

/**
 * @fileoverview Chat tree workshop
 * @description The editor's workshop mode (`ChatTreeEditor` prop `workshop`, off by default): the
 * tree typed live with a client, on a projector, like a mind map. One bar (the kinds' legend:
 * 1 GoTo, 2 Fixed, 3 LLM, 4 Exit, each a button too; undo, redo, fit, "to finish", the keys; then
 * the editor's `actions`: language, state, save, publish), then the cards laid out left to right
 * (`layoutChatWorkshop`) over the rest of the editor, zoomed to fit. Keys
 * (`getChatWorkshopCommand`): Enter = next card, Tab = sub-card (both typed on at once), Esc =
 * stop typing, 1-4 on a selected card = its kind (1 opens a search over the cards: the GoTo
 * target), Delete, Ctrl+Z / Ctrl+Shift+Z, arrows. Dragging a card onto another re-parents it.
 * A title enters the document as it is typed (300 ms after the last keystroke, and when typing
 * stops), one undo step per typing session.
 * Every change is a `workshop.ts` edit of the draft through the editor store (undoable).
 *
 * @version 0.1.0
 * @since 0.3.14
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import {
  Background,
  MarkerType,
  ReactFlow,
  useReactFlow,
  useViewportStore,
} from '@xyflow/react';
import type { Dimensions, Edge, NodeChangeset } from '@xyflow/react';
import { Keyboard, Maximize, Redo2, Undo2 } from 'lucide-react';

import {
  Button,
  Command,
  CommandDialog,
  Stack,
  Text,
} from '@donotdev/components';
import type { ChatTreeDocument } from '@donotdev/core';

import type { ChatEditorContext } from './context';
import { ChatWorkshopNode } from './ChatWorkshopNode';
import type {
  ChatWorkshopLook,
  ChatWorkshopNodeType,
} from './ChatWorkshopNode';
import { readChatText, translateChatIssue } from './helpers';
import { useChatTreeEditorStore } from './store';
import { fillVisibleHeight } from './viewport';
import {
  CHAT_WORKSHOP_KINDS,
  addChatWorkshopCard,
  createChatWorkshopRoot,
  estimateChatWorkshopCardHeight,
  freeChatWorkshopId,
  getChatWorkshopCommand,
  getChatWorkshopNeighbour,
  getChatWorkshopTree,
  isChatWorkshopCardToFinish,
  layoutChatWorkshop,
  linkChatWorkshopGoTo,
  listChatWorkshopToFinish,
  moveChatWorkshopCard,
  removeChatWorkshopCard,
  setChatWorkshopKind,
} from './workshop';
import type {
  ChatWorkshopCard,
  ChatWorkshopCommand,
  ChatWorkshopKind,
} from './workshop';

const nodeTypes = { workshop: ChatWorkshopNode };

/** Margin around the tree after a fit: about one card gap (`layoutChatWorkshop` gapY) per side. */
const FIT_PADDING = '24px';
/** A typed title enters the document this long after the last keystroke (ms). */
export const CHAT_WORKSHOP_TITLE_DELAY = 300;
/** Below this zoom the whole tree is no longer readable: the view follows the selected card. */
const READABLE_ZOOM = 0.6;
/** Layout width of a card: its token width (20rem) at the default root size, or the widest measured. */
const CARD_WIDTH = 320;

/** Header button variant of each kind (same colours as the cards). */
const KIND_VARIANTS = {
  goto: 'accent',
  fixed: 'success',
  llm: 'primary',
  exit: 'warning',
} as const satisfies Record<ChatWorkshopKind, string>;

const flowStyle = {
  // The jump arrowhead takes the edge colour variable; tree lines set their own stroke.
  '--xy-edge-stroke': 'var(--accent)',
  '--xy-background-color': 'var(--background)',
  '--xy-background-pattern-color': 'var(--border)',
  '--xy-node-color': 'var(--foreground)',
  '--xy-node-border': 'none',
  '--xy-node-border-selected': 'none',
  color: 'var(--foreground)',
} as const;
const treeEdgeStyle = {
  stroke: 'var(--muted-foreground)',
  strokeWidth: 'var(--border-width)',
} as const;
const jumpEdgeStyle = {
  stroke: 'var(--accent)',
  strokeWidth: 'var(--border-width)',
  strokeDasharray: '8 6',
} as const;
const jumpMarker = { type: MarkerType.ArrowClosed } as const;
/** Smallest canvas height (px) when the viewport leaves less under the bar. */
const MIN_CANVAS_HEIGHT = 320;
// The body's height is set from the visible area (`fillVisibleHeight`): the rest of the screen.
const bodyStyle = { minBlockSize: MIN_CANVAS_HEIGHT } as const;
const canvasStyle = {
  flex: '1 1 auto',
  minInlineSize: 0,
  outline: 'none',
} as const;
const listStyle = {
  inlineSize: 'var(--panel-width-sm)',
  maxInlineSize: '40%',
  overflowY: 'auto',
  paddingInline: 'var(--gap-md)',
  borderInlineStart: 'var(--border-hairline) solid var(--border)',
} as const;

/** Props of {@link ChatTreeWorkshop}. */
export interface ChatTreeWorkshopProps {
  draft: ChatTreeDocument;
  /** Language the cards are typed in. */
  language: string;
  /** Business named in the root card's greeting. */
  business: string;
  ctx: ChatEditorContext;
  rtl: boolean;
  /** Editor actions at the end of the bar (language, state, save, publish). */
  actions?: ReactNode;
}

const editor = () => useChatTreeEditorStore.getState();

/**
 * The workshop canvas with its header bar. Needs a `ReactFlowProvider` above it (`ChatTreeEditor`).
 *
 * @param props - Draft, language, business, editor context
 * @returns The workshop
 */
export function ChatTreeWorkshop({
  draft,
  language,
  business,
  ctx,
  rtl,
  actions,
}: ChatTreeWorkshopProps) {
  const { t } = ctx;
  const flow = useReactFlow<ChatWorkshopNodeType>();
  const canvasRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [gotoFor, setGotoFor] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  // React Flow's measured sizes, handed back on every node: a controlled node without them stays
  // hidden (`visibility: hidden`) forever.
  const [measured, setMeasured] = useState<
    Readonly<Record<string, Dimensions>>
  >({});
  const [drag, setDrag] = useState<{
    id: string;
    position: { x: number; y: number };
  } | null>(null);

  const hasRoot = Object.keys(draft.tree.welcome).length > 0;
  // A bot with no welcome step: the root card, the greeting naming the business.
  useEffect(() => {
    if (hasRoot) return;
    const greeting = t('chatbotEditor.workshop.greeting', {
      business,
      lng: language,
    });
    // The workshop's own start, not an edit: nothing to save or undo yet.
    if (
      editor().edit((current) =>
        createChatWorkshopRoot(current, language, greeting)
      )
    )
      useChatTreeEditorStore.setState({ dirty: false, past: [] });
  }, [hasRoot, business, language, t]);

  const tree = getChatWorkshopTree(draft.tree);
  const current =
    selected && tree.cards[selected] ? selected : (tree.tops[0] ?? null);
  const titleOf = (card: ChatWorkshopCard | undefined) =>
    card?.titleKey
      ? (readChatText(draft, language, card.titleKey, ctx.readQuoted) ?? '')
      : '';
  const nameOf = (card: ChatWorkshopCard | undefined) =>
    titleOf(card) || t('chatbotEditor.workshop.untitled');
  const toFinish = listChatWorkshopToFinish(draft, ctx.contract);

  /** Zoom to fit; too small to read: follow the selected card and its neighbours. */
  const fit = () => {
    void flow.fitView({ maxZoom: 1.25, padding: FIT_PADDING }).then(() => {
      if (flow.getZoom() >= READABLE_ZOOM || !current) return;
      const card = tree.cards[current];
      const near = [current, card?.parentId, ...(card?.children ?? [])];
      void flow.fitView({
        nodes: near.filter((id): id is string => !!id).map((id) => ({ id })),
        maxZoom: 1,
        padding: FIT_PADDING,
      });
    });
  };
  const fitRef = useRef(fit);
  useEffect(() => {
    fitRef.current = fit;
  });

  // The canvas fills the visible area under the bar, the page around it included (no scroll);
  // its real size is what fit uses.
  useEffect(() => {
    const fillViewport = () => {
      const body = bodyRef.current;
      if (!body) return;
      fillVisibleHeight(body, MIN_CANVAS_HEIGHT);
    };
    fillViewport();
    window.addEventListener('resize', fillViewport);
    return () => window.removeEventListener('resize', fillViewport);
  }, []);

  // Refit when cards come or go, once they are all measured, and when React Flow has the canvas's
  // new size (its own ResizeObserver, after a frame callback: fitting earlier used the old size).
  // Not on every title stored.
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const fitKey = `${tree.order.join('|')}#${tree.order.every((id) => measured[id]) ? 'measured' : 'estimated'}#${paneWidth}x${paneHeight}`;
  useEffect(() => {
    const frame = requestAnimationFrame(() => fitRef.current());
    return () => cancelAnimationFrame(frame);
  }, [fitKey]);

  const focusCanvas = () => canvasRef.current?.focus();

  // A title is stored as it is typed (debounced), so `onChange` and a save carry it; every store
  // of one typing session on a card is one undo step (its group).
  const titleSession = useRef<{ cardId: string; group: string } | null>(null);
  const sessions = useRef(0);
  const pendingTitle = useRef<{ cardId: string; value: string } | null>(null);
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Stores a typed title (only when it changed), in the card's typing session. */
  const storeTitle = (cardId: string, value: string) => {
    if (titleTimer.current) clearTimeout(titleTimer.current);
    titleTimer.current = null;
    pendingTitle.current = null;
    const latest = editor().draft;
    if (!latest) return;
    const card = getChatWorkshopTree(latest.tree).cards[cardId];
    if (!card?.titleKey) return;
    const before =
      readChatText(latest, language, card.titleKey, ctx.readQuoted) ?? '';
    if (value === before) return;
    if (titleSession.current?.cardId !== cardId) {
      sessions.current += 1;
      titleSession.current = {
        cardId,
        group: `title:${cardId}:${sessions.current}`,
      };
    }
    editor().setText(
      language,
      card.titleKey,
      value,
      titleSession.current.group
    );
  };
  /** Typing stopped on a card: its last value is stored, the next typing is a new undo step. */
  const endTyping = (cardId: string, value: string) => {
    storeTitle(cardId, value);
    if (titleSession.current?.cardId === cardId) titleSession.current = null;
  };
  /** A keystroke on a card: its title is stored once typing pauses. */
  const typeTitle = (cardId: string, value: string) => {
    if (titleTimer.current) clearTimeout(titleTimer.current);
    pendingTitle.current = { cardId, value };
    titleTimer.current = setTimeout(
      () => storeTitle(cardId, value),
      CHAT_WORKSHOP_TITLE_DELAY
    );
  };
  const storeTitleRef = useRef(storeTitle);
  useEffect(() => {
    storeTitleRef.current = storeTitle;
  });
  // Leaving the workshop with a title not stored yet: store it.
  useEffect(
    () => () => {
      const pending = pendingTitle.current;
      if (pending) storeTitleRef.current(pending.cardId, pending.value);
    },
    []
  );

  /** Adds a card after or under `cardId` and types on it. */
  const addCard = (cardId: string, place: 'child' | 'sibling') => {
    const latest = editor().draft;
    if (!latest) return;
    const card = getChatWorkshopTree(latest.tree).cards[cardId];
    if (!card) return;
    // The root card has no siblings: Enter on it adds its next child (as in a mind map).
    const where =
      place === 'sibling' && card.choiceId === undefined ? 'child' : place;
    if (where === 'child' && card.nodeKind !== 'menu') return;
    const id = freeChatWorkshopId(latest);
    if (editor().edit((doc) => addChatWorkshopCard(doc, cardId, where, id))) {
      setSelected(id);
      setEditing(id);
    }
  };

  const setKind = (cardId: string, kind: ChatWorkshopKind) => {
    const card = tree.cards[cardId];
    if (!card || card.parentId === null || card.choiceId === undefined) return;
    if (card.kind !== 'goto' && card.children.length > 0) return;
    if (kind === 'goto') {
      setGotoFor(cardId);
      return;
    }
    if (card.kind === 'goto') return;
    editor().edit((doc) =>
      setChatWorkshopKind(doc, cardId, card.kind === kind ? null : kind, {
        action: ctx.actions[0]?.value,
        resolver: ctx.lookups[0]?.value,
      })
    );
  };

  const removeCard = (cardId: string) => {
    const card = tree.cards[cardId];
    if (!card || card.parentId === null) return;
    const after =
      getChatWorkshopNeighbour(tree, cardId, 'previous') ??
      getChatWorkshopNeighbour(tree, cardId, 'next') ??
      card.parentId;
    if (editor().edit((doc) => removeChatWorkshopCard(doc, cardId)))
      setSelected(after);
  };

  const run = (command: ChatWorkshopCommand, typed: string | null) => {
    if (!current) return;
    if (editing !== null && typed !== null) endTyping(editing, typed);
    const card = editing ?? current;
    switch (command.type) {
      case 'sibling':
      case 'child':
        addCard(card, command.type);
        return;
      case 'leave':
        setEditing(null);
        focusCanvas();
        return;
      case 'type':
        if (tree.cards[card]?.titleKey) setEditing(card);
        return;
      case 'kind':
        setKind(card, command.kind);
        return;
      case 'delete':
        removeCard(card);
        return;
      case 'undo':
        editor().undo();
        return;
      case 'redo':
        editor().redo();
        return;
      case 'select': {
        const next = getChatWorkshopNeighbour(tree, card, command.to);
        if (next) setSelected(next);
        return;
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const typing = editing !== null;
    // Not typing: keys of the canvas itself only (not of a focused control inside it).
    if (gotoFor !== null || (!typing && event.target !== event.currentTarget))
      return;
    const command = getChatWorkshopCommand(
      {
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        isComposing: event.nativeEvent.isComposing,
      },
      typing,
      rtl
    );
    if (!command) return;
    event.preventDefault();
    event.stopPropagation();
    const field = event.target;
    run(
      command,
      typing && 'value' in field && typeof field.value === 'string'
        ? field.value
        : null
    );
  };

  const kindLabel = (card: ChatWorkshopCard): string => {
    if (card.kind) return t(`chatbotEditor.workshop.kind.${card.kind}`);
    if (card.nodeKind !== 'menu')
      return t(`chatbotEditor.kind.${card.nodeKind ?? 'menu'}`);
    return isChatWorkshopCardToFinish(card)
      ? t('chatbotEditor.workshop.toFinish')
      : t('chatbotEditor.workshop.choice');
  };
  const lookOf = (card: ChatWorkshopCard): ChatWorkshopLook => {
    if (card.kind) return card.kind;
    if (card.nodeKind !== 'menu') return 'other';
    return isChatWorkshopCardToFinish(card) ? 'toFinish' : 'choice';
  };

  const widest = Math.max(
    CARD_WIDTH,
    ...Object.values(measured).map((size) => size.width)
  );
  const positions = layoutChatWorkshop(tree, {
    cardWidth: widest,
    direction: rtl ? 'rtl' : 'ltr',
    cardHeight: (card) =>
      measured[card.id]?.height ??
      estimateChatWorkshopCardHeight(titleOf(card)),
  });

  const nodes: ChatWorkshopNodeType[] = tree.order.flatMap((id) => {
    const card = tree.cards[id];
    if (!card) return [];
    const position =
      drag?.id === id ? drag.position : (positions[id] ?? { x: 0, y: 0 });
    const size = measured[id];
    return [
      {
        id,
        type: 'workshop',
        position,
        // Drawn (and its title field focusable) at once: React Flow hides a node until it has a
        // size, so a new card's field would take focus only after measuring, losing keystrokes.
        initialWidth: widest,
        initialHeight: estimateChatWorkshopCardHeight(titleOf(card)),
        ...(size ? { measured: size } : {}),
        draggable: card.choiceId !== undefined && editing !== id,
        connectable: false,
        selectable: false,
        focusable: false,
        data: {
          look: lookOf(card),
          kindLabel: kindLabel(card),
          title: titleOf(card),
          untitled: t('chatbotEditor.workshop.untitled'),
          titleLabel: t('chatbotEditor.workshop.titleLabel'),
          ...(card.target
            ? {
                jump: t('chatbotEditor.workshop.jumpsTo', {
                  target: nameOf(tree.cards[card.target]),
                }),
              }
            : {}),
          selected: id === current,
          editing: id === editing,
          language,
          rtl,
          onType: (value: string) => typeTitle(id, value),
          onLeave: (value: string) => {
            endTyping(id, value);
            setEditing((current) => (current === id ? null : current));
          },
        },
      },
    ];
  });

  const edges: Edge[] = [];
  for (const id of tree.order) {
    const card = tree.cards[id];
    if (!card) continue;
    if (card.parentId !== null) {
      edges.push({
        id: `tree|${id}`,
        source: card.parentId,
        target: id,
        style: treeEdgeStyle,
        selectable: false,
        focusable: false,
      });
    }
    if (card.target && tree.cards[card.target]) {
      edges.push({
        id: `jump|${id}`,
        source: id,
        target: card.target,
        style: jumpEdgeStyle,
        markerEnd: jumpMarker,
        animated: true,
        selectable: false,
        focusable: false,
      });
    }
  }

  const onNodesChange = (changes: NodeChangeset<ChatWorkshopNodeType>) => {
    const sizes = changes
      .getByType('dimensions')
      .filter((change) => change.dimensions !== undefined);
    if (sizes.length > 0) {
      setMeasured((known) => {
        const next = { ...known };
        for (const change of sizes) {
          if (change.dimensions) next[change.id] = change.dimensions;
        }
        return next;
      });
    }
    for (const change of changes.getByType('position')) {
      if (change.dragging && change.position)
        setDrag({ id: change.id, position: change.position });
    }
  };

  const onNodeDragStop = (_: unknown, node: ChatWorkshopNodeType) => {
    setDrag(null);
    const onto = flow
      .getIntersectingNodes(node)
      .map((other) => tree.cards[other.id])
      .find((card) => card?.nodeKind === 'menu' && card.id !== node.id);
    if (onto) {
      editor().edit((doc) => moveChatWorkshopCard(doc, node.id, onto.id));
    }
    focusCanvas();
  };

  const link = (target: string) => {
    const cardId = gotoFor;
    setGotoFor(null);
    if (cardId === null) return;
    editor().edit((doc) => linkChatWorkshopGoTo(doc, cardId, target));
    focusCanvas();
  };
  const gotoCard = gotoFor ? tree.cards[gotoFor] : undefined;
  const targets = tree.order.flatMap((id) => {
    const card = tree.cards[id];
    if (!card?.nodeId || card.id === gotoCard?.nodeId) return [];
    const nodeId = card.nodeId;
    return [
      {
        label: nameOf(card),
        value: id,
        description: t('chatbotEditor.workshop.level', {
          level: card.depth + 1,
        }),
        onSelect: () => link(nodeId),
      },
    ];
  });

  const past = useChatTreeEditorStore((s) => s.past.length);
  const future = useChatTreeEditorStore((s) => s.future.length);
  /** A header button acts on the selected card, then hands the keys back to the canvas. */
  const fromHeader = (command: ChatWorkshopCommand) => {
    run(command, null);
    if (command.type !== 'kind' || command.kind !== 'goto') focusCanvas();
  };

  return (
    <Stack gap="tight">
      <Stack
        direction="row"
        gap="medium"
        align="center"
        justify="between"
        wrap="wrap"
      >
        <Stack
          direction="row"
          gap="tight"
          align="center"
          wrap="wrap"
          width="fit"
          role="group"
          aria-label={t('chatbotEditor.workshop.legend')}
        >
          {CHAT_WORKSHOP_KINDS.map((kind, index) => (
            <Button
              key={kind}
              variant={KIND_VARIANTS[kind]}
              tooltip={t(`chatbotEditor.workshop.hint.${kind}`)}
              onClick={() => fromHeader({ type: 'kind', kind })}
            >
              {`${index + 1} · ${t(`chatbotEditor.workshop.kind.${kind}`)}`}
            </Button>
          ))}
          <Button
            variant="ghost"
            icon={Undo2}
            aria-label={t('chatbotEditor.workshop.undo')}
            tooltip={t('chatbotEditor.workshop.undo')}
            disabled={past === 0}
            onClick={() => fromHeader({ type: 'undo' })}
          />
          <Button
            variant="ghost"
            icon={Redo2}
            aria-label={t('chatbotEditor.workshop.redo')}
            tooltip={t('chatbotEditor.workshop.redo')}
            disabled={future === 0}
            onClick={() => fromHeader({ type: 'redo' })}
          />
          <Button
            variant="ghost"
            icon={Maximize}
            aria-label={t('chatbotEditor.fitView')}
            tooltip={t('chatbotEditor.fitView')}
            onClick={fit}
          />
          <Button
            variant={showList ? 'secondary' : 'outline'}
            badge={toFinish.length}
            aria-pressed={showList}
            onClick={() => setShowList((open) => !open)}
          >
            {t('chatbotEditor.workshop.toFinish')}
          </Button>
          <Button
            variant="ghost"
            icon={Keyboard}
            aria-label={t('chatbotEditor.workshop.keys')}
            tooltip={t('chatbotEditor.workshop.keys')}
          />
        </Stack>
        {actions && (
          <Stack
            direction="row"
            gap="tight"
            align="center"
            wrap="wrap"
            width="fit"
          >
            {actions}
          </Stack>
        )}
      </Stack>

      <Stack ref={bodyRef} direction="row" gap="none" style={bodyStyle}>
        <Stack
          ref={canvasRef}
          tabIndex={0}
          role="group"
          aria-label={t('chatbotEditor.workshop.canvasLabel')}
          onKeyDown={onKeyDown}
          style={canvasStyle}
        >
          <ReactFlow<ChatWorkshopNodeType>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_, node) => {
              setSelected(node.id);
              if (editing !== node.id) focusCanvas();
            }}
            onNodeDoubleClick={(_, node) => {
              setSelected(node.id);
              if (tree.cards[node.id]?.titleKey) setEditing(node.id);
            }}
            onNodeDragStop={onNodeDragStop}
            onPaneClick={focusCanvas}
            nodesConnectable={false}
            elementsSelectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            disableKeyboardA11y
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            zoomOnDoubleClick={false}
            fitView
            minZoom={0.1}
            style={flowStyle}
            aria-label={t('chatbotEditor.canvasLabel')}
          >
            <Background />
          </ReactFlow>
        </Stack>
        {showList && (
          <Stack
            as="aside"
            gap="tight"
            aria-label={t('chatbotEditor.workshop.toFinish')}
            style={listStyle}
          >
            <Text level="h5" as="h2">
              {t('chatbotEditor.workshop.toFinish')}
            </Text>
            {toFinish.length === 0 ? (
              <Text variant="muted">
                {t('chatbotEditor.workshop.nothingToFinish')}
              </Text>
            ) : (
              toFinish.map((entry, index) => (
                <Button
                  key={`${entry.cardId}|${index}`}
                  variant="ghost"
                  wrap
                  onClick={() => {
                    setSelected(entry.cardId);
                    void flow.fitView({
                      nodes: [{ id: entry.cardId }],
                      maxZoom: 1,
                    });
                    focusCanvas();
                  }}
                >
                  {`${nameOf(tree.cards[entry.cardId])} · ${
                    entry.issue
                      ? translateChatIssue(entry.issue, t, ctx.languageName)
                      : t('chatbotEditor.workshop.noKind')
                  }`}
                </Button>
              ))
            )}
          </Stack>
        )}
      </Stack>

      <CommandDialog
        open={gotoFor !== null}
        onOpenChange={(open) => {
          if (open) return;
          setGotoFor(null);
          focusCanvas();
        }}
        title={t('chatbotEditor.workshop.gotoTitle', {
          card: nameOf(gotoCard),
        })}
      >
        <Command
          placeholder={t('chatbotEditor.workshop.gotoSearch')}
          items={targets}
        />
      </CommandDialog>
    </Stack>
  );
}
