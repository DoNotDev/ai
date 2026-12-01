'use client';
// packages/features/ai/src/chatbot/admin/turns.ts

/**
 * @fileoverview Admin turn reads
 * @description The turns of a period for the admin components (statistics, conversations), read
 * through the CRUD layer (`readChatTurns`), the conversations computed from them
 * (`chatConversationsFromTurns`), the bot named by `appConfig.ai.chatbot`, and the display
 * helpers they share. Client only.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useMemo } from 'react';

import { useAIConfig, useQuery } from '@donotdev/core';
import type {
  AIChatbotConfig,
  ChatStoredConversation,
  ChatStoredTurn,
} from '@donotdev/core';

import { readChatTurns } from '../storage';
import { chatConversationsFromTurns } from '../summarizeConversations';

/** Periods the admin components offer, in days (last 7, 30, 90 days). */
export const CHAT_ADMIN_PERIOD_DAYS = [7, 30, 90] as const;

/** A period of {@link CHAT_ADMIN_PERIOD_DAYS}. */
export type ChatAdminPeriodDays = (typeof CHAT_ADMIN_PERIOD_DAYS)[number];

/**
 * The bot the admin components work on: `appConfig.ai.chatbot`, or null when the app config has
 * none (the components then say so).
 *
 * @returns The bot's config, or null
 */
export function useChatbotAdminConfig(): AIChatbotConfig | null {
  return useAIConfig()?.chatbot ?? null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Characters of a conversation id shown in lists. */
export const CHAT_SHORT_ID_LENGTH = 8;

/** The short conversation id lists show (the reference a hand-off e-mail quotes). */
export const shortConversationId = (conversationId: string): string =>
  conversationId.slice(0, CHAT_SHORT_ID_LENGTH);

/**
 * ISO instant `days` days before `now`: the turns from there on belong to the period.
 *
 * @param days - Period length
 * @param now - Reference instant
 */
export const chatPeriodStart = (days: number, now: Date): string =>
  new Date(now.getTime() - days * DAY_MS).toISOString();

/**
 * The bot's turns of the last `days` days (client only, read again when the period changes);
 * with `conversationId`, only that conversation's. `enabled: false` reads nothing.
 *
 * @param bot - Bot id
 * @param days - Period length
 * @param conversationId - One conversation (its detail)
 * @param enabled - Default true
 */
export function useChatTurns(
  bot: string,
  days: ChatAdminPeriodDays,
  conversationId?: string,
  enabled = true
) {
  const since = useMemo(() => chatPeriodStart(days, new Date()), [days]);
  return useQuery<ChatStoredTurn[]>({
    queryKey: ['ai', 'chatbot', 'turns', bot, since, conversationId ?? null],
    queryFn: () => readChatTurns({ bot, since, conversationId }),
    enabled,
    ssr: false,
  });
}

/**
 * The bot's conversations of the last `days` days, computed from the period's turns
 * (`chatConversationsFromTurns`; the same read as {@link useChatTurns}), newest first.
 *
 * @param bot - Bot id
 * @param days - Period length
 */
export function useChatConversations(bot: string, days: ChatAdminPeriodDays) {
  const turns = useChatTurns(bot, days);
  const data: ChatStoredConversation[] | undefined = useMemo(
    () => (turns.data ? chatConversationsFromTurns(turns.data) : undefined),
    [turns.data]
  );
  return { data, error: turns.error, refetch: turns.refetch };
}
