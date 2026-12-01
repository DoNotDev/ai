'use client';
// packages/features/ai/src/chatbot/react/useChatTreeTenant.ts

/**
 * @fileoverview Published tree → tenant
 * @description Runs a published `ChatTreeDocument` in the widget: registers its texts as the
 * tenant namespace bundle (one per language) in the app's i18n instance, then returns the tenant
 * for `ChatBot`. The widget and engine need no other change. SSR safe: registration runs in an
 * effect (client only); until then the hook returns `null`.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import { useEffect, useState } from 'react';

import type { ChatTenant, ChatTreeDocument } from '@donotdev/core';

import { chatTenantFromDocument, registerChatTreeMessages } from '../document';
import type { ChatI18nBundleTarget } from '../document';
import { useChatShell } from './shell';

/**
 * The tenant of a published document, once its texts are registered; `null` before (server
 * render, first client pass, no document yet). A new document (new version) registers its texts
 * and returns a new tenant; `ChatBot` reads the tenant at mount, so key it by version
 * (`key={document.version}`) to switch a mounted widget.
 *
 * @example
 * ```tsx
 * const document = usePublishedTree('shop'); // the app's loader (e.g. one Supabase select)
 * const tenant = useChatTreeTenant(document);
 * return tenant ? <ChatBot key={tenant.id} tenant={tenant} … /> : null;
 * ```
 *
 * @param document - Published document, or null while loading
 * @returns Tenant to pass to `ChatBot`, or null
 */
export function useChatTreeTenant(
  document: ChatTreeDocument | null
): ChatTenant | null {
  const { i18n } = useChatShell().useTranslation();
  const target: ChatI18nBundleTarget | null = i18n;
  const [tenant, setTenant] = useState<{
    source: ChatTreeDocument;
    tenant: ChatTenant;
  } | null>(null);

  useEffect(() => {
    if (!document || !target) return;
    registerChatTreeMessages(document, target);
    setTenant({ source: document, tenant: chatTenantFromDocument(document) });
  }, [document, target]);

  return tenant && tenant.source === document ? tenant.tenant : null;
}
