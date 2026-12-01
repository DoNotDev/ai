'use client';
// packages/features/ai/src/chatbot/admin/ChatConversations.tsx

/**
 * @fileoverview Bot conversations (admin)
 * @description Read-only list of a bot's conversations over the last 7, 30 or 90 days, newest
 * first: when, which conversation, who (a login or a visitor), audience, device, entry, how it
 * ended, CSAT and its comment, rated answers, turns, tree version and model cost. First and
 * foremost, the poor end ratings (up to `CHAT_CSAT_POOR_MAX`) with what the visitor said went
 * wrong. Selecting a conversation shows its turns: who spoke, which step, what the visitor
 * clicked, typed, answered or rated, and the model cost. The page opens on a conversation given
 * in its URL (`?conversation=<id>&days=<7|30|90>`, see `ChatStatsProps.conversationHref`).
 * Client only.
 *
 * The bot is `appConfig.ai.chatbot.bot`; the conversations are computed from the turns read
 * through the CRUD layer (admins).
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useState } from 'react';

import {
  Alert,
  Button,
  DataTable,
  Section,
  Skeleton,
  Stack,
  Text,
} from '@donotdev/components';
import type { TableColumn } from '@donotdev/components';
import { CHAT_CSAT_POOR_MAX, formatDate, useTranslation } from '@donotdev/core';
import type { ChatStoredConversation, ChatStoredTurn } from '@donotdev/core';

import { ChatPeriodPicker } from './ChatStats';
import { ChatbotNotConfigured } from './ChatbotNotConfigured';
import {
  shortConversationId,
  useChatbotAdminConfig,
  useChatConversations,
  useChatTurns,
} from './turns';
import { CHAT_ADMIN_PERIOD_DAYS } from './turns';
import type { ChatAdminPeriodDays } from './turns';

/**
 * URL query parameters that open the conversations page on one conversation
 * (`?conversation=<id>&days=<7|30|90>`).
 */
export const CHAT_CONVERSATION_QUERY = {
  conversation: 'conversation',
  days: 'days',
} as const;

/** The conversation and period the page URL asks for (client only: read once, on mount). */
function conversationFromUrl(): { id: string | null; days: ChatAdminPeriodDays | null } {
  if (typeof window === 'undefined') return { id: null, days: null };
  const query = new URLSearchParams(window.location.search);
  const days = Number(query.get(CHAT_CONVERSATION_QUERY.days));
  return {
    id: query.get(CHAT_CONVERSATION_QUERY.conversation),
    days: CHAT_ADMIN_PERIOD_DAYS.find((d) => d === days) ?? null,
  };
}

/** Props of {@link ChatConversations}. */
export interface ChatConversationsProps {
  /**
   * Shown for a login (`userId`), e.g. its e-mail from the app's user list. Absent: the start of
   * the login id.
   */
  userLabel?: (userId: string) => string;
}

interface TurnRow extends Record<string, unknown> {
  id: string;
  turn: ChatStoredTurn;
}
interface ConversationRow extends Record<string, unknown> {
  id: string;
  conversation: ChatStoredConversation;
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * What the visitor did on a turn, in words (clicked choice, typed text, form answers, end
 * rating); null for a bot turn.
 *
 * @param turn - Stored turn
 * @param t - Translate (`ai` namespace)
 */
export function describeChatTurnInput(
  turn: ChatStoredTurn,
  t: Translate
): string | null {
  const input = turn.input;
  if (!input) return null;
  const parts: string[] = [];
  if (input.choiceId) parts.push(t('chatbotAdmin.input.choice', { id: input.choiceId }));
  if (input.text) parts.push(input.text);
  for (const [field, value] of Object.entries(input.answers ?? {})) {
    parts.push(`${field}: ${typeof value === 'string' ? value : value.join(', ')}`);
  }
  if (input.csat) {
    const score = t(`chatbot.csat.scores.${input.csat.score}`);
    parts.push(
      input.csat.comment
        ? t('chatbotAdmin.input.csatComment', { score, comment: input.csat.comment })
        : t('chatbotAdmin.input.csat', { score })
    );
  }
  return parts.join(' · ');
}

/**
 * The recorded conversations of the app's bot (`appConfig.ai.chatbot`), for an admin page
 * (`ChatbotConversationsTemplate` of `@donotdev/templates` renders it); selecting one shows its turns. Without the
 * config entry it says so.
 *
 * @param props - Login labels
 */
export function ChatConversations(props: ChatConversationsProps) {
  const config = useChatbotAdminConfig();
  if (!config) return <ChatbotNotConfigured />;
  return <ChatConversationsBody bot={config.bot} {...props} />;
}

function ChatConversationsBody({
  bot,
  userLabel,
}: ChatConversationsProps & { bot: string }) {
  const { t, language } = useTranslation('ai');
  const [fromUrl] = useState(conversationFromUrl);
  const [days, setDays] = useState<ChatAdminPeriodDays>(fromUrl.days ?? 7);
  const [selected, setSelected] = useState<string | null>(fromUrl.id);
  const conversations = useChatConversations(bot, days);
  const detail = useChatTurns(bot, days, selected ?? undefined, selected !== null);
  const c = (key: string) => t(`chatbotAdmin.conversations.columns.${key}`);
  const none = t('chatbotAdmin.none');
  const when = (at: string) =>
    formatDate(at, language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const who = (userId: string | null) =>
    userId === null
      ? t('chatbotAdmin.visitor')
      : userLabel
        ? userLabel(userId)
        : shortConversationId(userId);

  const rows: ConversationRow[] = (conversations.data ?? []).map((conversation) => ({
    id: conversation.conversationId,
    conversation,
  }));
  const columns: TableColumn<ConversationRow>[] = [
    { key: 'at', title: c('at'), render: (_, { conversation }) => when(conversation.lastAt) },
    {
      key: 'conversation',
      title: c('conversation'),
      render: (_, { conversation }) => shortConversationId(conversation.conversationId),
    },
    { key: 'user', title: c('user'), render: (_, { conversation }) => who(conversation.userId) },
    { key: 'audience', title: c('audience'), render: (_, { conversation }) => conversation.audience ?? none },
    {
      key: 'device',
      title: c('device'),
      render: (_, { conversation }) =>
        conversation.device ? t(`chatbotEntities.options.device.${conversation.device}`) : none,
    },
    {
      key: 'entry',
      title: c('entry'),
      render: (_, { conversation }) =>
        conversation.entry ? t(`chatbotEntities.options.entry.${conversation.entry}`) : none,
    },
    {
      key: 'outcome',
      title: c('outcome'),
      render: (_, { conversation }) =>
        conversation.outcomeAction
          ? `${t(`chatbotEntities.options.outcome.${conversation.outcome}`)}: ${conversation.outcomeAction}`
          : t(`chatbotEntities.options.outcome.${conversation.outcome}`),
    },
    {
      key: 'csat',
      title: c('csat'),
      render: (_, { conversation }) =>
        conversation.csatScore === null
          ? none
          : conversation.csatComment
            ? t('chatbotAdmin.conversations.csatComment', {
                score: t(`chatbot.csat.scores.${conversation.csatScore}`),
                comment: conversation.csatComment,
              })
            : t(`chatbot.csat.scores.${conversation.csatScore}`),
    },
    {
      key: 'turns',
      title: c('turns'),
      align: 'end',
      render: (_, { conversation }) => String(conversation.turnCount),
    },
    {
      key: 'version',
      title: c('version'),
      align: 'end',
      render: (_, { conversation }) =>
        conversation.treeVersion === null ? none : String(conversation.treeVersion),
    },
    {
      key: 'cost',
      title: c('cost'),
      align: 'end',
      render: (_, { conversation }) =>
        t('chatbotAdmin.conversations.costTotal', { usd: conversation.costUsd.toFixed(5) }),
    },
  ];

  // What went wrong: the poor end ratings, the comment first (the point of the rating).
  const poorRows: ConversationRow[] = rows.filter(
    ({ conversation }) =>
      conversation.csatScore !== null && conversation.csatScore <= CHAT_CSAT_POOR_MAX
  );
  const poorColumns: TableColumn<ConversationRow>[] = [
    {
      key: 'comment',
      title: t('chatbotAdmin.conversations.poor.comment'),
      render: (_, { conversation }) =>
        conversation.csatComment ?? t('chatbotAdmin.conversations.poor.noComment'),
    },
    {
      key: 'score',
      title: c('csat'),
      render: (_, { conversation }) =>
        conversation.csatScore === null
          ? none
          : t(`chatbot.csat.scores.${conversation.csatScore}`),
    },
    { key: 'at', title: c('at'), render: (_, { conversation }) => when(conversation.lastAt) },
  ];

  const turnRows: TurnRow[] = (detail.data ?? []).map((turn) => ({
    id: `${turn.conversationId}:${turn.seq}`,
    turn,
  }));
  const turnColumns: TableColumn<TurnRow>[] = [
    { key: 'at', title: c('at'), render: (_, { turn }) => when(turn.at) },
    {
      key: 'actor',
      title: c('actor'),
      render: (_, { turn }) => t(`chatbotEntities.options.actor.${turn.actor}`),
    },
    { key: 'node', title: c('node'), render: (_, { turn }) => turn.nodeId },
    {
      key: 'input',
      title: c('input'),
      render: (_, { turn }) => describeChatTurnInput(turn, t) ?? none,
    },
    {
      key: 'cost',
      title: c('cost'),
      align: 'end',
      render: (_, { turn }) =>
        turn.cost
          ? t('chatbotAdmin.conversations.costValue', {
              usd: turn.cost.usd.toFixed(5),
              tokens: turn.cost.inputTokens + turn.cost.outputTokens,
            })
          : none,
    },
  ];

  return (
    <Stack gap="large">
      <Stack gap="tight">
        <Text variant="muted">{t('chatbotAdmin.conversations.hint')}</Text>
        <ChatPeriodPicker
          days={days}
          onChange={(next) => {
            setSelected(null);
            setDays(next);
          }}
        />
      </Stack>
      {conversations.error ? (
        <Alert
          variant="error"
          title={t('chatbotAdmin.error')}
          description={conversations.error.message}
        >
          <Button intent="reload" variant="outline" onClick={() => void conversations.refetch()}>
            {t('chatbotAdmin.retry')}
          </Button>
        </Alert>
      ) : !conversations.data ? (
        <Skeleton size="text" lines={3} aria-label={t('chatbotAdmin.loading')} />
      ) : rows.length === 0 ? (
        <Text variant="muted">{t('chatbotAdmin.empty', { days })}</Text>
      ) : (
        <>
          <Section title={t('chatbotAdmin.conversations.poor.title')} textAlign="start">
            {poorRows.length === 0 ? (
              <Text variant="muted">{t('chatbotAdmin.conversations.poor.empty')}</Text>
            ) : (
              <Stack gap="medium">
                <DataTable
                  data={poorRows}
                  columns={poorColumns}
                  getRowId={(row) => row.id}
                  onRowClick={(row) => setSelected(row.id)}
                  searchable={false}
                />
                <Text level="small" variant="muted">
                  {t('chatbotAdmin.conversations.poor.hint')}
                </Text>
              </Stack>
            )}
          </Section>
          <DataTable
            data={rows}
            columns={columns}
            getRowId={(row) => row.id}
            onRowClick={(row) => setSelected(row.id)}
            searchable={false}
          />
        </>
      )}
      {selected === null ? null : (
        <Stack gap="medium">
          <Stack direction="row" gap="tight" align="center">
            <Text weight="semibold">
              {t('chatbotAdmin.conversations.detail', { id: shortConversationId(selected) })}
            </Text>
            <Button variant="ghost" onClick={() => setSelected(null)}>
              {t('chatbotAdmin.conversations.closeDetail')}
            </Button>
          </Stack>
          {detail.error ? (
            <Alert variant="error" title={t('chatbotAdmin.error')} description={detail.error.message} />
          ) : !detail.data ? (
            <Skeleton size="text" lines={3} aria-label={t('chatbotAdmin.loading')} />
          ) : (
            <DataTable
              data={turnRows}
              columns={turnColumns}
              getRowId={(row) => row.id}
              searchable={false}
              sortable={false}
            />
          )}
        </Stack>
      )}
    </Stack>
  );
}
