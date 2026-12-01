'use client';
// packages/features/ai/src/chatbot/admin/ChatbotNotConfigured.tsx

/**
 * @fileoverview Admin notice: no bot configured
 * @description What the admin components show when the app config has no `ai.chatbot` entry:
 * the bot's admin cannot know which bot to edit or read (fail loud, translated).
 *
 * @version 0.1.0
 * @since 0.3.11
 * @author AMBROISE PARK Consulting
 */

import { Alert } from '@donotdev/components';
import { useTranslation } from '@donotdev/core';

/**
 * Error notice: `appConfig.ai.chatbot` is missing.
 *
 * @returns The notice
 */
export function ChatbotNotConfigured() {
  const { t } = useTranslation('ai');
  return (
    <Alert
      variant="error"
      title={t('chatbotAdmin.notConfigured.title')}
      description={t('chatbotAdmin.notConfigured.description')}
    />
  );
}
