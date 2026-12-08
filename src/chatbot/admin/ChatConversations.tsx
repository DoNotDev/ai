'use client';
// packages/features/ai/src/chatbot/admin/ChatConversations.tsx

/**
 * @fileoverview Bot conversations (admin)
 * @description Read-only list of a bot's conversations over a period (7, 30 or 90 days), newest
 * first, paginated and searchable: when, who (a login or a visitor), device, how it ended, the
 * end rating, turns. Opening one (row click or its open button) shows it in a side sheet: its
 * details (audience, entry, version, cost, the rating's comment) then its turns (who spoke, which
 * step, what the visitor clicked, typed, answered or rated, the model cost). The period and the
 * open conversation are the caller's (`ChatbotAdminTemplate` keeps them in the URL). Client only.
 *
 * The bot is `appConfig.ai.chatbot.bot`; the conversations are computed from the turns read
 * through the CRUD layer (admins).
 *
 * @version 0.3.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import {
  Alert,
  Button,
  DataTable,
  DescriptionList,
  Sheet,
  Stack,
  Text,
} from '@donotdev/components';
import type { TableColumn } from '@donotdev/components';
import { formatDate, translateChatText, useTranslation } from '@donotdev/core';
import type {
  ChatOutputText,
  ChatRouting,
  ChatStoredConversation,
  ChatStoredTurn,
} from '@donotdev/core';

import { ChatbotNotConfigured } from './ChatbotNotConfigured';
import {
  shortConversationId,
  useChatbotAdminConfig,
  useChatConversations,
  useChatTurns,
} from './turns';
import type { ChatAdminPeriodDays } from './turns';

/**
 * URL query parameters of the bot's admin page (`ChatbotAdminTemplate`): the tab, the period and
 * the open conversation (`?conversation=<id>&days=<7|30|90>` opens one).
 */
export const CHAT_CONVERSATION_QUERY = {
  tab: 'tab',
  conversation: 'conversation',
  days: 'days',
} as const;

/** Props of {@link ChatConversations}. */
export interface ChatConversationsProps {
  /** Period read, in days. */
  days: ChatAdminPeriodDays;
  /** The conversation shown in the side sheet, null for none. */
  conversationId: string | null;
  /** Called with the conversation to show (row opened), or null (sheet closed). */
  onConversationChange: (conversationId: string | null) => void;
  /**
   * Shown for a login (`userId`), e.g. its e-mail from the app's user list. Absent: the start of
   * the login id.
   */
  userLabel?: (userId: string) => string;
}

/** One row of the list: the values it shows (search and sort read them). */
interface ConversationRow extends Record<string, unknown> {
  id: string;
  lastAt: string;
  user: string;
  device: string;
  outcome: string;
  ratings: string;
  turns: number;
}

/** One turn of the open conversation. */
interface TurnRow extends Record<string, unknown> {
  id: string;
  at: string;
  actor: string;
  node: string;
  message: string;
  cost: string;
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * A stored routing in words: the target's id (after `step:` or `intent:`) and its
 * confidence, two decimals; `blocked` alone.
 */
const describeChatRouting = ({ target, confidence }: ChatRouting): string => {
  const id = target.slice(target.lastIndexOf(':') + 1);
  return confidence === null ? id : `${id} (${confidence.toFixed(2)})`;
};

/**
 * A turn in words, verbatim as the visitor saw it (each text's `rendered`; one stored before
 * 2026-12-08 reads "no longer available"): a bot turn's lines and replies; the visitor's tapped
 * reply, typed text with how the router read it (« salut ça va → greeting (0.94) »: the target's
 * id without its kind prefix, Jev's confidence; « → blocked » has none), a prompt's answer, a
 * generate step's reply (its text, verbatim) or the reply its check refused (marked, never shown to
 * the visitor), a 👍 / 👎 rating, the former end rating.
 *
 * @param turn - Stored turn (as read: `parseChatStoredTurn`)
 * @param t - Translate (`ai` namespace)
 * @returns The turn's text, empty when it showed nothing
 */
export function describeChatTurn(turn: ChatStoredTurn, t: Translate): string {
  const parts: string[] = [];
  const say = (text: ChatOutputText) => translateChatText(t, text);
  for (const output of turn.outputs ?? []) {
    if (output.type === 'text' && turn.input?.choiceId !== undefined) {
      parts.push(t('chatbotAdmin.input.choice', { label: say(output.text) }));
    } else if (output.type === 'text' || output.type === 'error') {
      parts.push(say(output.text));
    } else if (output.type === 'choices') {
      parts.push(output.choices.map((choice) => say(choice.label)).join(' · '));
    }
  }
  const input = turn.input;
  if (!input) return parts.join(' · ');
  if (input.text) {
    parts.push(input.route ? `${input.text} → ${describeChatRouting(input.route)}` : input.text);
  }
  if (input.refused !== undefined) parts.push(t('chatbotAdmin.input.refused', { text: input.refused }));
  for (const [field, value] of Object.entries(input.answers ?? {})) {
    parts.push(`${field}: ${typeof value === 'string' ? value : value.join(', ')}`);
  }
  if (input.ratedSeq !== undefined) {
    parts.push(
      t(`chatbotAdmin.input.rating.${input.rating ?? 'cleared'}`, { seq: input.ratedSeq })
    );
  }
  // The former end rating (1-3), stored before 2026-12-04.
  if (input.csat) {
    parts.push(
      input.csat.comment
        ? t('chatbotAdmin.input.csatComment', {
            score: input.csat.score,
            comment: input.csat.comment,
          })
        : t('chatbotAdmin.input.csat', { score: input.csat.score })
    );
  }
  return parts.join(' · ');
}

/**
 * The recorded conversations of the app's bot (`appConfig.ai.chatbot`), for its admin page
 * (`ChatbotAdminTemplate` of `@donotdev/templates` renders it). Without the config entry it says
 * so.
 *
 * @param props - Period, open conversation, login labels
 */
export function ChatConversations(props: ChatConversationsProps) {
  const config = useChatbotAdminConfig();
  if (!config) return <ChatbotNotConfigured />;
  return <ChatConversationsBody bot={config.bot} {...props} />;
}

function ChatConversationsBody({
  bot,
  days,
  conversationId,
  onConversationChange,
  userLabel,
}: ChatConversationsProps & { bot: string }) {
  const { t, language } = useTranslation('ai');
  const conversations = useChatConversations(bot, days);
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
  const outcomeOf = (conversation: ChatStoredConversation) =>
    conversation.outcomeAction
      ? `${t(`chatbotEntities.options.outcome.${conversation.outcome}`)}: ${conversation.outcomeAction}`
      : t(`chatbotEntities.options.outcome.${conversation.outcome}`);
  const ratingsOf = (conversation: ChatStoredConversation) =>
    conversation.ratingsUp + conversation.ratingsDown === 0
      ? none
      : t('chatbotAdmin.conversations.ratings', {
          up: conversation.ratingsUp,
          down: conversation.ratingsDown,
        });

  const rows: ConversationRow[] = (conversations.data ?? []).map((conversation) => ({
    id: conversation.conversationId,
    lastAt: conversation.lastAt,
    user: who(conversation.userId),
    device: conversation.device
      ? t(`chatbotEntities.options.device.${conversation.device}`)
      : none,
    outcome: outcomeOf(conversation),
    ratings: ratingsOf(conversation),
    turns: conversation.turnCount,
  }));
  const columns: TableColumn<ConversationRow>[] = [
    { key: 'at', title: c('at'), dataIndex: 'lastAt', render: (value) => when(String(value)) },
    { key: 'user', title: c('user'), dataIndex: 'user' },
    { key: 'device', title: c('device'), dataIndex: 'device' },
    { key: 'outcome', title: c('outcome'), dataIndex: 'outcome' },
    { key: 'ratings', title: c('ratings'), dataIndex: 'ratings' },
    { key: 'turns', title: c('turns'), dataIndex: 'turns', align: 'end' },
  ];
  const open = conversations.data?.find((item) => item.conversationId === conversationId);

  return (
    <Stack gap="medium">
      <Text variant="muted">{t('chatbotAdmin.conversations.hint')}</Text>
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
      ) : (
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(row) => row.id}
          onRowClick={(row) => onConversationChange(row.id)}
          onRowOpen={(row) => onConversationChange(row.id)}
          openLabel={t('chatbotAdmin.conversations.open')}
          loading={!conversations.data}
          emptyState={t('chatbotAdmin.empty', { days })}
        />
      )}
      <Sheet
        open={conversationId !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) onConversationChange(null);
        }}
        title={
          conversationId === null
            ? undefined
            : t('chatbotAdmin.conversations.detail', { id: shortConversationId(conversationId) })
        }
      >
        {conversationId === null ? null : (
          <Stack gap="large">
            {open ? (
              <DescriptionList
                orientation="rows"
                items={[
                  { label: c('at'), value: when(open.lastAt) },
                  { label: c('user'), value: who(open.userId) },
                  {
                    label: c('audience'),
                    value: open.audience ? t(`chatbotEntities.options.audience.${open.audience}`) : none,
                  },
                  {
                    label: c('device'),
                    value: open.device ? t(`chatbotEntities.options.device.${open.device}`) : none,
                  },
                  {
                    label: c('entry'),
                    value: open.entry ? t(`chatbotEntities.options.entry.${open.entry}`) : none,
                  },
                  { label: c('outcome'), value: outcomeOf(open) },
                  { label: c('ratings'), value: ratingsOf(open) },
                  {
                    label: c('version'),
                    value: open.treeVersion === null ? none : String(open.treeVersion),
                  },
                  {
                    label: c('cost'),
                    value: t('chatbotAdmin.conversations.costTotal', {
                      usd: open.costUsd.toFixed(5),
                    }),
                  },
                ]}
              />
            ) : null}
            <ConversationTurns bot={bot} days={days} conversationId={conversationId} />
          </Stack>
        )}
      </Sheet>
    </Stack>
  );
}

/** The turns of one conversation, in order. */
function ConversationTurns({
  bot,
  days,
  conversationId,
}: {
  bot: string;
  days: ChatAdminPeriodDays;
  conversationId: string;
}) {
  const { t, language } = useTranslation('ai');
  const detail = useChatTurns(bot, days, conversationId);
  const c = (key: string) => t(`chatbotAdmin.conversations.columns.${key}`);
  const none = t('chatbotAdmin.none');
  const rows: TurnRow[] = (detail.data ?? []).map((turn) => ({
    id: `${turn.conversationId}:${turn.seq}`,
    at: formatDate(turn.at, language, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }),
    actor: t(`chatbotEntities.options.actor.${turn.actor}`),
    node: turn.nodeId,
    message: describeChatTurn(turn, t) || none,
    cost: turn.cost
      ? t('chatbotAdmin.conversations.costValue', {
          usd: turn.cost.usd.toFixed(5),
          tokens: turn.cost.inputTokens + turn.cost.outputTokens,
        })
      : none,
  }));
  const columns: TableColumn<TurnRow>[] = [
    { key: 'at', title: c('at'), dataIndex: 'at' },
    { key: 'actor', title: c('actor'), dataIndex: 'actor' },
    { key: 'node', title: c('node'), dataIndex: 'node' },
    { key: 'message', title: c('message'), dataIndex: 'message', lines: 2 },
    { key: 'cost', title: c('cost'), dataIndex: 'cost', align: 'end' },
  ];

  return detail.error ? (
    <Alert variant="error" title={t('chatbotAdmin.error')} description={detail.error.message} />
  ) : (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(row) => row.id}
      searchable={false}
      sortable={false}
      loading={!detail.data}
    />
  );
}
