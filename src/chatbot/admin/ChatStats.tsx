'use client';
// packages/features/ai/src/chatbot/admin/ChatStats.tsx

/**
 * @fileoverview Bot statistics (admin)
 * @description How the app's bot performs over the last 7, 30 or 90 days. From its conversations
 * (computed from the stored turns, `chatConversationsFromTurns`): first, what visitors said went
 * wrong after a poor end rating (each linked to its conversation with `conversationHref`); then
 * how many, how they ended (answered, handed to a person, action, abandoned), the end rating
 * (1-3), and the same outcomes by audience, device, entry and tree version. From its stored
 * turns: typed questions the tree did not answer (what it does not cover yet), model
 * cost and calls, per-step counts by published version, answers
 * per level. Figures: `summarizeChatConversations`, `summarizeChatTurns`,
 * `summarizeChatStepsByVersion`. Read-only, client only.
 *
 * @version 0.2.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  Alert,
  Button,
  Card,
  DataTable,
  Grid,
  Section,
  Skeleton,
  Stack,
  Text,
  ToggleGroup,
} from '@donotdev/components';
import type { TableColumn } from '@donotdev/components';
import {
  formatDate,
  useQuery,
  useTranslation,
} from '@donotdev/core';
import type { ChatStoredTurn } from '@donotdev/core';

import { summarizeChatConversations } from '../summarizeConversations';
import type {
  ChatConversationsSummary,
  ChatOutcomeBreakdownRow,
} from '../summarizeConversations';
import {
  summarizeChatStepsByVersion,
  summarizeChatTurns,
} from '../summarizeTurns';
import type {
  ChatTurnsSummary,
  ChatTurnsSummaryOptions,
} from '../summarizeTurns';
import { chatHandoffActions } from '../contract';
import { loadPublishedChatDocument } from '../storage';
import { ChatbotNotConfigured } from './ChatbotNotConfigured';
import {
  shortConversationId,
  useChatbotAdminConfig,
  useChatConversations,
  useChatTurns,
} from './turns';
import type { ChatAdminPeriodDays } from './turns';
import { CHAT_ADMIN_PERIOD_DAYS } from './turns';

const LEVELS = ['L0', 'L1', 'L2', 'L3'] as const;

interface CountRow extends Record<string, unknown> {
  id: string;
  label: string;
  count: number;
}
interface StepRow extends Record<string, unknown> {
  id: string;
  version: number | null;
  node: string;
  count: number;
}
interface UnmatchedRow extends Record<string, unknown> {
  id: string;
  text: string;
  at: string;
  conversation: string;
}
interface BreakdownRow extends Record<string, unknown> {
  id: string;
  label: string;
  conversations: number;
  answered: number;
  handoff: number;
  action: number;
  abandoned: number;
}
interface CommentRow extends Record<string, unknown> {
  id: string;
  comment: string;
  score: number;
  at: string;
  conversationId: string;
}

/** Props of {@link ChatStats}. */
export interface ChatStatsProps {
  /**
   * Summary options. Default: the fallback node of the latest published tree (unanswered typed
   * questions) and the contract's actions flagged `handoff` (`appConfig.ai.chatbot.contract`).
   */
  summary?: ChatTurnsSummaryOptions;
  /**
   * Link of a conversation on the app's conversations page (`ChatConversations` opens the one
   * its URL names: `?conversation=<id>&days=<period>`, `CHAT_CONVERSATION_QUERY`), e.g.
   * `(id, days) => \`/admin/chatbot/conversations?conversation=${id}&days=${days}\``. Absent:
   * comments show the short conversation id, no link.
   */
  conversationHref?: (conversationId: string, days: ChatAdminPeriodDays) => string;
}

/** A period choice (7, 30, 90 days). */
export function ChatPeriodPicker({
  days,
  onChange,
}: {
  days: ChatAdminPeriodDays;
  onChange: (days: ChatAdminPeriodDays) => void;
}) {
  const { t } = useTranslation('ai');
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={String(days)}
      onValueChange={(value) => {
        // A second press on the chosen period deselects it (empty value): the period stays.
        const next = CHAT_ADMIN_PERIOD_DAYS.find((d) => String(d) === value);
        if (next !== undefined) onChange(next);
      }}
      items={CHAT_ADMIN_PERIOD_DAYS.map((d) => ({
        value: String(d),
        label: t('chatbotAdmin.period', { days: d }),
      }))}
    />
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <Card
      elevated={false}
      content={
        <Stack gap="none">
          <Text level="small" variant="muted">
            {label}
          </Text>
          <Text level="h3" as="span" weight="semibold">
            {value}
          </Text>
        </Stack>
      }
    />
  );
}

function Block({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Section title={title} textAlign="start">
      <Stack gap="medium">
        {children}
        {hint ? (
          <Text level="small" variant="muted">
            {hint}
          </Text>
        ) : null}
      </Stack>
    </Section>
  );
}

function Figures({
  summary,
  conv,
  turns,
  options,
  days,
  conversationHref,
}: {
  summary: ChatTurnsSummary;
  conv: ChatConversationsSummary;
  turns: readonly ChatStoredTurn[];
  options: ChatTurnsSummaryOptions;
  days: ChatAdminPeriodDays;
  conversationHref: ChatStatsProps['conversationHref'];
}) {
  const { t, language } = useTranslation('ai');
  const k = (key: string, params?: Record<string, unknown>) =>
    t(`chatbotAdmin.stats.${key}`, params);
  const { typed } = summary;
  const levelRows: CountRow[] = LEVELS.map((level) => ({
    id: level,
    label: k(`levels.${level}`),
    count: summary.botTurnsByLevel[level],
  }));
  // Per step and published version: an edited step is never mixed with its former text.
  const byVersion = summarizeChatStepsByVersion(turns, options);
  const nodeRows: StepRow[] = byVersion.map((n) => ({
    id: `${n.version ?? 'code'}:${n.nodeId}`,
    version: n.version,
    node: n.nodeId,
    count: n.count,
  }));
  const versionLabel = (version: number | null) =>
    version === null ? k('codeTree') : k('version', { version });
  const unmatchedRows: UnmatchedRow[] = typed.unmatchedTexts.map((u, index) => ({
    id: `${u.conversationId}:${u.at}:${index}`,
    text: u.text,
    at: u.at,
    conversation: shortConversationId(u.conversationId),
  }));
  const percentOf = (count: number) =>
    conv.conversations === 0
      ? t('chatbotAdmin.none')
      : k('kpi.percent', { percent: Math.round((100 * count) / conv.conversations) });
  const breakdownRows = (
    dimension: string,
    rows: ChatOutcomeBreakdownRow[]
  ): BreakdownRow[] =>
    rows.map((row) => ({
      ...row,
      id: String(row.key),
      label:
        row.key === null
          ? t('chatbotAdmin.none')
          : dimension === 'device' || dimension === 'entry'
            ? t(`chatbotEntities.options.${dimension}.${row.key}`)
            : row.key,
    }));
  // The point of the end rating: what went wrong (poor ratings), not the score.
  const commentRows: CommentRow[] = conv.csat.comments
    .filter((c) => c.poor)
    .map((c) => ({
      id: c.conversationId,
      comment: c.comment,
      score: c.score,
      at: c.at,
      conversationId: c.conversationId,
    }));

  const countColumns = (labelTitle: string): TableColumn<CountRow>[] => [
    { key: 'label', title: labelTitle, render: (_, row) => row.label },
    {
      key: 'count',
      title: k('columns.count'),
      align: 'end',
      render: (_, row) => String(row.count),
    },
  ];
  const stepColumns: TableColumn<StepRow>[] = [
    {
      key: 'version',
      title: k('columns.version'),
      render: (_, row) => versionLabel(row.version),
    },
    { key: 'node', title: k('columns.node'), render: (_, row) => row.node },
    {
      key: 'count',
      title: k('columns.count'),
      align: 'end',
      render: (_, row) => String(row.count),
    },
  ];
  const breakdownColumns = (title: string): TableColumn<BreakdownRow>[] => [
    { key: 'label', title, render: (_, row) => row.label },
    ...(['conversations', 'answered', 'handoff', 'action', 'abandoned'] as const).map(
      (key) => ({
        key,
        title: k(`columns.${key}`),
        align: 'end' as const,
        render: (_: unknown, row: BreakdownRow) => String(row[key]),
      })
    ),
  ];
  const commentColumns: TableColumn<CommentRow>[] = [
    { key: 'comment', title: k('columns.comment'), render: (_, row) => row.comment },
    {
      key: 'score',
      title: k('columns.score'),
      render: (_, row) => t(`chatbot.csat.scores.${row.score}`),
    },
    {
      key: 'at',
      title: k('columns.date'),
      render: (_, row) =>
        formatDate(row.at, language, {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
    },
    {
      key: 'conversation',
      title: k('columns.conversation'),
      render: (_, row) =>
        conversationHref ? (
          <Button
            variant="link"
            render={({ children, ...props }) => (
              <a {...props} href={conversationHref(row.conversationId, days)}>
                {children}
              </a>
            )}
          >
            {shortConversationId(row.conversationId)}
          </Button>
        ) : (
          shortConversationId(row.conversationId)
        ),
    },
  ];
  const unmatchedColumns: TableColumn<UnmatchedRow>[] = [
    { key: 'text', title: k('columns.text'), render: (_, row) => row.text },
    {
      key: 'at',
      title: k('columns.date'),
      render: (_, row) =>
        formatDate(row.at, language, {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
    },
    {
      key: 'conversation',
      title: k('columns.conversation'),
      render: (_, row) => row.conversation,
    },
  ];

  return (
    <Stack gap="large">
      <Block title={k('comments.title')} hint={k('comments.hint')}>
        {commentRows.length === 0 ? (
          <Text variant="muted">{k('comments.empty')}</Text>
        ) : (
          <DataTable
            data={commentRows}
            columns={commentColumns}
            getRowId={(row) => row.id}
            searchable={false}
          />
        )}
      </Block>
      <Grid cols={[2, 2, 3, 3]} gap="tight">
        <Kpi label={k('kpi.conversations')} value={String(conv.conversations)} />
        <Kpi label={k('kpi.answered')} value={percentOf(conv.answered)} />
        <Kpi label={k('kpi.handoffs')} value={percentOf(conv.handoff)} />
        <Kpi label={k('kpi.actions')} value={percentOf(conv.action)} />
        <Kpi label={k('kpi.abandoned')} value={percentOf(conv.abandoned)} />
        <Kpi
          label={k('kpi.unmatched')}
          value={k('kpi.unmatchedValue', {
            unmatched: typed.unmatched,
            total: typed.total,
          })}
        />
        <Kpi
          label={k('kpi.cost')}
          value={k('kpi.costValue', { usd: summary.costUsd.toFixed(5) })}
        />
        <Kpi label={k('kpi.modelCalls')} value={String(summary.modelCalls)} />
        <Kpi
          label={k('kpi.csat')}
          value={
            conv.csat.average === null
              ? t('chatbotAdmin.none')
              : k('kpi.csatValue', {
                  average: conv.csat.average.toFixed(1),
                  count: conv.csat.count,
                })
          }
        />
      </Grid>
      <Block
        title={k('unmatched.title')}
        hint={
          unmatchedRows.length > 0
            ? k('unmatched.hint', { count: unmatchedRows.length })
            : undefined
        }
      >
        {unmatchedRows.length === 0 ? (
          <Text variant="muted">{k('unmatched.empty')}</Text>
        ) : (
          <DataTable
            data={unmatchedRows}
            columns={unmatchedColumns}
            getRowId={(row) => row.id}
            searchable={false}
          />
        )}
      </Block>
      {(
        [
          ['audience', conv.by.audience],
          ['device', conv.by.device],
          ['entry', conv.by.entry],
          ['version', conv.by.version],
        ] as const
      ).map(([dimension, rows]) => (
        <Block key={dimension} title={k(`by.${dimension}`)}>
          <DataTable
            data={breakdownRows(dimension, rows)}
            columns={breakdownColumns(k(`by.${dimension}Column`))}
            getRowId={(row) => row.id}
            searchable={false}
            sortable={false}
          />
        </Block>
      ))}
      <Block title={k('nodes.title')}>
        <DataTable
          data={nodeRows}
          columns={stepColumns}
          getRowId={(row) => row.id}
          searchable={false}
        />
      </Block>
      <Block title={k('levels.title')} hint={k('levels.hint')}>
        <DataTable
          data={levelRows}
          columns={countColumns(k('columns.level'))}
          getRowId={(row) => row.id}
          searchable={false}
          sortable={false}
        />
      </Block>
    </Stack>
  );
}

/**
 * Statistics of the app's bot (`appConfig.ai.chatbot`), for an admin page
 * (`ChatbotStatsTemplate` of `@donotdev/templates` renders it). Reads every turn of the period through the CRUD
 * layer (fails loud past `CHAT_ADMIN_MAX_TURNS`); conversations are computed from them. Without
 * the config entry it says so.
 *
 * @param props - Summary options (default from the published tree and the contract)
 */
export function ChatStats(props: ChatStatsProps) {
  const config = useChatbotAdminConfig();
  if (!config) return <ChatbotNotConfigured />;
  return (
    <ChatStatsBody
      bot={config.bot}
      handoffActions={chatHandoffActions(config.contract)}
      {...props}
    />
  );
}

function ChatStatsBody({
  bot,
  handoffActions,
  summary: given,
  conversationHref,
}: ChatStatsProps & { bot: string; handoffActions: string[] }) {
  const { t } = useTranslation('ai');
  const [days, setDays] = useState<ChatAdminPeriodDays>(30);
  const published = useQuery({
    queryKey: ['ai', 'chatbot', 'published', bot],
    queryFn: () => loadPublishedChatDocument(bot),
    enabled: given === undefined,
    ssr: false,
  });
  const fallbackNodeId = published.data?.tree.freeText?.fallback;
  const options: ChatTurnsSummaryOptions = given ?? {
    handoffActions,
    ...(fallbackNodeId === undefined ? {} : { fallbackNodeId }),
  };
  const turns = useChatTurns(bot, days);
  const conversations = useChatConversations(bot, days);
  const summary = turns.data ? summarizeChatTurns(turns.data, options) : null;
  const conv = conversations.data
    ? summarizeChatConversations(conversations.data, options)
    : null;
  const failure = turns.error ?? conversations.error ?? published.error;

  return (
    <Stack gap="large">
      <Stack gap="tight">
        <Text variant="muted">{t('chatbotAdmin.stats.hint')}</Text>
        <ChatPeriodPicker days={days} onChange={setDays} />
      </Stack>
      {failure ? (
        <Alert
          variant="error"
          title={t('chatbotAdmin.error')}
          description={failure.message}
        >
          <Button
            intent="reload"
            variant="outline"
            onClick={() => {
              void turns.refetch();
              void conversations.refetch();
            }}
          >
            {t('chatbotAdmin.retry')}
          </Button>
        </Alert>
      ) : summary === null || conv === null || !turns.data ? (
        <Skeleton size="text" lines={3} aria-label={t('chatbotAdmin.loading')} />
      ) : summary.turns === 0 ? (
        <Text variant="muted">{t('chatbotAdmin.empty', { days })}</Text>
      ) : (
        <Figures
          summary={summary}
          conv={conv}
          turns={turns.data}
          options={options}
          days={days}
          conversationHref={conversationHref}
        />
      )}
    </Stack>
  );
}
