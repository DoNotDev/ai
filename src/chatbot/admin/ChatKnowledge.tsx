'use client';
// packages/features/ai/src/chatbot/admin/ChatKnowledge.tsx

/**
 * @fileoverview The bot's knowledge base (admin)
 * @description « Refresh knowledge » runs the app's feeder (`refreshChatKnowledge`: the
 * `chatbot-knowledge` function the app deploys) and says what it wrote, left and deleted; below,
 * the read-only list of the entries the reserved `faq` intent answers from (level, language,
 * question, source, when it was read). Client only. The bot is `appConfig.ai.chatbot.bot`.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useState } from 'react';

import { Alert, Button, DataTable, Stack, Text } from '@donotdev/components';
import type { TableColumn } from '@donotdev/components';
import { formatDate, useQuery, useTranslation } from '@donotdev/core';
import type { ChatKnowledgeEntry, ChatKnowledgeRefreshResult } from '@donotdev/core';

import { readChatKnowledge, refreshChatKnowledge } from '../storage';
import { ChatbotNotConfigured } from './ChatbotNotConfigured';
import { useChatbotAdminConfig } from './turns';

/** One row of the list. */
interface KnowledgeRow extends Record<string, unknown> {
  id: string;
  audience: string;
  language: string;
  question: string;
  source: string;
  fetchedAt: string;
}

/**
 * The knowledge base of the app's bot (`appConfig.ai.chatbot`), for its admin page
 * (`ChatbotAdminTemplate` of `@donotdev/templates` renders it). Without the config entry it says
 * so.
 */
export function ChatKnowledge() {
  const config = useChatbotAdminConfig();
  if (!config) return <ChatbotNotConfigured />;
  return <ChatKnowledgeBody bot={config.bot} />;
}

function ChatKnowledgeBody({ bot }: { bot: string }) {
  const { t, language } = useTranslation('ai');
  const entries = useQuery<ChatKnowledgeEntry[]>({
    queryKey: ['ai', 'chatbot', 'knowledge', bot],
    queryFn: () => readChatKnowledge(bot),
    ssr: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshed, setRefreshed] = useState<ChatKnowledgeRefreshResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const c = (key: string) => t(`chatbotAdmin.knowledge.columns.${key}`);

  const refresh = async () => {
    setRefreshing(true);
    setFailed(null);
    setRefreshed(null);
    try {
      setRefreshed(await refreshChatKnowledge());
      await entries.refetch();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setRefreshing(false);
    }
  };

  const rows: KnowledgeRow[] = (entries.data ?? []).map((entry) => ({
    id: `${entry.language}\u0000${entry.audience}\u0000${entry.key}`,
    audience: t(`chatbotEntities.options.audience.${entry.audience}`),
    language: entry.language,
    question: entry.question,
    source: entry.source,
    fetchedAt: entry.fetchedAt,
  }));
  const columns: TableColumn<KnowledgeRow>[] = [
    { key: 'audience', title: c('audience'), dataIndex: 'audience' },
    { key: 'language', title: c('language'), dataIndex: 'language' },
    { key: 'question', title: c('question'), dataIndex: 'question' },
    { key: 'source', title: c('source'), dataIndex: 'source' },
    {
      key: 'fetchedAt',
      title: c('fetchedAt'),
      dataIndex: 'fetchedAt',
      render: (value) =>
        formatDate(String(value), language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    },
  ];

  return (
    <Stack gap="medium">
      <Text variant="muted">{t('chatbotAdmin.knowledge.hint')}</Text>
      <Button intent="reload" variant="outline" loading={refreshing} onClick={() => void refresh()}>
        {t('chatbotAdmin.knowledge.refresh')}
      </Button>
      {failed !== null ? (
        <Alert variant="error" title={t('chatbotAdmin.knowledge.refreshFailed')} description={failed} />
      ) : null}
      {refreshed ? (
        <Alert
          variant="success"
          title={t('chatbotAdmin.knowledge.refreshed', { ...refreshed })}
        />
      ) : null}
      {entries.error ? (
        <Alert variant="error" title={t('chatbotAdmin.error')} description={entries.error.message}>
          <Button intent="reload" variant="outline" onClick={() => void entries.refetch()}>
            {t('chatbotAdmin.retry')}
          </Button>
        </Alert>
      ) : (
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(row) => row.id}
          loading={!entries.data}
          emptyState={t('chatbotAdmin.knowledge.empty')}
        />
      )}
    </Stack>
  );
}
