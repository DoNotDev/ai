// packages/features/ai/src/chatbot/store/answers.ts

/**
 * @fileoverview The bot's messages built from the server's answers
 * @description Pure builders, no store, no side effect: the bot's messages for a capability's
 * result, a route's reply, a browser capability's button, and a stored conversation rebuilt turn
 * by turn ({@link transcriptOf}). The store builds every bot message with them, live and when a
 * signed-in visitor's conversation is resumed; an admin screen draws a stored conversation with
 * them (`ChatTranscript`), so a transcript shows what the visitor saw. Importing this module never
 * creates the store (whose module registers the chatbot runtime).
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import { AI_ERROR, CHAT_ERROR, ERROR_CODES } from '@donotdev/core';
import type {
  Action,
  CapabilityCard,
  CardAction,
  CapabilityResult,
  ChatContent,
  ChatError,
  ChatMessage,
  ChatRating,
  ChatTurn,
  ListResult,
  RouteResult,
} from '@donotdev/core';

import { isRecord } from './steps';

/** The server codes the store tells apart (`ERROR_CODES`, `AI_ERROR`); any other is `server`. */
export const ERROR_OF: Readonly<Record<string, ChatError>> = {
  [ERROR_CODES.PERMISSION_DENIED]: CHAT_ERROR.FORBIDDEN,
  [AI_ERROR.IN_PROGRESS]: CHAT_ERROR.IN_PROGRESS,
  [AI_ERROR.KEY_REUSED]: CHAT_ERROR.KEY_REUSED,
};

/**
 * What the builders read of a capability's card: its title (a button's, when the button has
 * none), its done text, whether it runs in the browser and whether it only reads. A list's
 * `CapabilityCard` is one; an admin read of a conversation gives these alone (`conversation`'s
 * `capabilities`), so a transcript titles its buttons as the visitor's list did.
 */
export interface AnswerCard {
  title: string;
  doneText?: string;
  browser?: true;
  annotations: Pick<CapabilityCard['annotations'], 'readOnlyHint'>;
}

/** A capability's card by name, or undefined when the reader's cards do not hold it. */
export type CardOf = (name: string) => AnswerCard | undefined;

/**
 * The card lookup of a list.
 *
 * @param list - The server's list, or null before the first
 * @returns Its cards by name
 */
export function cardsIn(list: ListResult | null): CardOf {
  return (name) => list?.capabilities.find((c) => c.name === name);
}

/**
 * Each button with its title: its own, else its capability's card's (the list's language).
 *
 * @param actions - Buttons
 * @param cardOf - The cards the titles come from
 * @returns The buttons, titled
 */
export function titled(actions: readonly Action[], cardOf: CardOf): readonly Action[] {
  return actions.map((action) => {
    const title = action.title ?? cardOf(action.name)?.title;
    return title === undefined || title === action.title ? action : { ...action, title };
  });
}

/**
 * The turn number the server logged for a result (`_meta.seq`): what a rating names.
 *
 * @param result - A server result
 * @returns `{ seq }`, or nothing when the result carries none
 */
export function seqOf(result: { _meta?: { seq: number } }): { seq?: number } {
  return result._meta ? { seq: result._meta.seq } : {};
}

/** A bot message before the store gives it its id and time (`message`). */
export type BotMessage = Omit<ChatMessage, 'id' | 'at'>;

/**
 * A result's content as the chat window shows it: cards with a `shown` count keep only their
 * first `shown` items (the result holds them all for API and MCP clients: `search` returns every
 * eligible item). Cards without it, and any other content, are kept as sent.
 *
 * @param content - The result's `structuredContent`
 * @returns The content the message carries
 */
export function shownContent(content: ChatContent): ChatContent {
  const { cards } = content;
  if (cards?.shown === undefined) return content;
  return { ...content, cards: { ...cards, items: cards.items.slice(0, cards.shown) } };
}

/**
 * A card's buttons (`cards.actions`) for one item: each action's arguments with its `fields`
 * taken from the item's row; an action whose field the row lacks (null or absent) is left out.
 *
 * @param actions - The cards' buttons
 * @param item - The card's row
 * @returns The item's buttons, in order
 */
export function cardActionsOf(
  actions: readonly CardAction[],
  item: Readonly<Record<string, unknown>>
): Action[] {
  return actions.flatMap(({ fields, ...action }) => {
    const taken = Object.entries(fields).map(([argument, field]) => [argument, item[field]] as const);
    if (taken.some(([, value]) => value === undefined || value === null)) return [];
    return [{ ...action, arguments: { ...action.arguments, ...Object.fromEntries(taken) } }];
  });
}

/**
 * The bot's messages for a capability's result, built the same live (`apply`) and when a
 * signed-in visitor's conversation is rebuilt from its stored turns: a refusal no step takes as
 * a server error with the issues' messages; each `input_required` request's message; else the
 * answer (the card's done text, the task, or the content ({@link shownContent}: cards cut to the
 * count the chat shows), follow-up buttons and « Anything else? » of a completed write). The
 * result's turn number (`_meta.seq`) is what a rating names.
 *
 * @param capability - The capability called
 * @param card - Its card in the list (absent on a rebuild when the caller may not use it now)
 * @param result - The server's result
 * @returns The messages, before `message` titles their buttons
 */
export function answersOf(
  capability: string,
  card: AnswerCard | undefined,
  result: CapabilityResult
): BotMessage[] {
  const turn = { capability, ...seqOf(result) };
  if (result.resultType === 'complete' && 'isError' in result)
    return [
      {
        actor: 'bot',
        error: CHAT_ERROR.SERVER,
        text: result.issues.map((issue) => issue.message).join('\n'),
        ...turn,
      },
    ];
  if (result.resultType === 'input_required')
    return Object.values(result.inputRequests).map((r): BotMessage => ({
      actor: 'bot',
      text: r.params.message,
      ...turn,
    }));
  // a protocol round (the files go up, the call is sent again): nothing to say
  if (result.resultType === 'upload_required') return [];
  return [
    {
      actor: 'bot',
      ...turn,
      ...(card?.doneText !== undefined ? { text: card.doneText } : {}),
      ...(result.resultType === 'task'
        ? { task: result.task }
        : {
            // a completed write closes its send: the bot asks « Anything else? »
            ...(card?.annotations.readOnlyHint === false ? { followUp: true as const } : {}),
            // why: the server checked structuredContent against the capability's outputSchema
            ...(isRecord(result.structuredContent)
              ? { content: shownContent(result.structuredContent as ChatContent) }
              : {}),
            ...(result.actions ? { actions: result.actions } : {}),
          }),
    },
  ];
}

/**
 * The router's fixed reply to a typed text (any outcome but a capability), with `offer` joined.
 *
 * @param result - The route's result
 * @param offer - Buttons added after the router's own
 * @returns The bot's message
 */
export function replyOf(
  result: Exclude<RouteResult, { outcome: 'capability' }>,
  offer: readonly Action[] = []
): BotMessage {
  return { actor: 'bot', text: result.text, actions: [...result.actions, ...offer], ...seqOf(result) };
}

/**
 * A browser capability reached by typed text: its button, the router's answer (rated like any).
 *
 * @param name - The browser capability
 * @param turn - The route's turn number
 * @returns The bot's message
 */
export function buttonOf(name: string, turn: { seq?: number }): BotMessage {
  return { actor: 'bot', capability: name, actions: [{ name }], ...turn };
}

/**
 * The bot's messages of one stored turn: the server's answer as sent, through the live builders,
 * its turn number put back as `_meta.seq`. An error answer carries no number (as live); a routed
 * capability shows only a browser one's button (the others answered in their own call's turn). A
 * turn of an entity verb on a table (`"<verb>.<table>"`) is the verb's.
 *
 * @param turn - The stored turn
 * @param cardOf - The reader's cards (done texts, browser capabilities)
 * @returns The bot's messages, before their buttons are titled
 */
export function storedAnswersOf(turn: ChatTurn, cardOf: CardOf): BotMessage[] {
  const sent = turn.message;
  // an entity verb's turn is logged under its table's unit (`browse.orders`): the card is the verb's
  const name = turn.capability === null ? null : (turn.capability.split('.')[0] as string);
  if ('error' in sent)
    return [
      {
        actor: 'bot',
        error: ERROR_OF[sent.code] ?? CHAT_ERROR.SERVER,
        ...(name !== null ? { capability: name } : {}),
      },
    ];
  const meta = { _meta: { seq: turn.seq } };
  if ('outcome' in sent) {
    if (sent.outcome !== 'capability') return [replyOf({ ...sent, ...meta })];
    return cardOf(sent.name)?.browser ? [buttonOf(sent.name, { seq: turn.seq })] : [];
  }
  if (name === null)
    throw new Error(`[chatbot] stored turn ${turn.seq} answers a call but names no capability`);
  return answersOf(name, cardOf(name), { ...sent, ...meta });
}

/**
 * A stored turn as a transcript reads it: `message` null when its answer was not stored (an admin
 * read of the widget's own calls).
 */
export type TranscriptTurn = Omit<ChatTurn, 'message'> & { message: ChatTurn['message'] | null };

/** One transcript message with the visitor's rating of it (on the turn's last numbered answer). */
export interface TranscriptEntry {
  message: ChatMessage;
  rating: ChatRating | null;
}

/**
 * A stored conversation rebuilt as the visitor saw it: each turn's words as their bubble, the
 * server's answer as sent through the live builders (buttons titled from `cardOf`), both at the
 * turn's time; the turn's rating on its last numbered answer.
 *
 * @param turns - The stored turns, in order
 * @param cardOf - The reader's cards
 * @param id - A new message id
 * @returns The transcript, in order
 */
export function transcriptOf(
  turns: readonly TranscriptTurn[],
  cardOf: CardOf,
  id: () => string
): TranscriptEntry[] {
  return turns.flatMap((turn) => {
    const built = (m: BotMessage): ChatMessage => ({
      id: id(),
      at: turn.at,
      ...m,
      ...(m.actions ? { actions: titled(m.actions, cardOf) } : {}),
    });
    const said =
      turn.text !== null ? [built({ actor: 'user', text: turn.text, seq: turn.seq })] : [];
    const { message } = turn;
    const answers = message === null ? [] : storedAnswersOf({ ...turn, message }, cardOf).map(built);
    const rated = answers.findLast((m) => m.seq !== undefined);
    return [
      ...said.map((m) => ({ message: m, rating: null })),
      ...answers.map((m) => ({ message: m, rating: m === rated ? turn.rating : null })),
    ];
  });
}
