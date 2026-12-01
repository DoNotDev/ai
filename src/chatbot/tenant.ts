// packages/features/ai/src/chatbot/tenant.ts

/**
 * @fileoverview Chatbot tenant overlay merge
 * @description Applies a per-client overlay on top of a shared base tenant.
 *
 * @version 0.1.0
 * @since 0.3.3
 * @author AMBROISE PARK Consulting
 */

import type {
  ChatNode,
  ChatTenant,
  ChatTenantOverlay,
  ChatTree,
} from '@donotdev/core';

/**
 * Merges an overlay into a base tenant without mutating either.
 * Overlay nodes replace base nodes with the same id (`null` removes one); `roots` and
 * `intents` replace the base lists when given; `freeText: null` removes the base policy;
 * `config` is shallow-merged; `namespace` overrides when given; the result id is the overlay id.
 *
 * @param base - Shared tenant
 * @param overlay - Client changes
 * @returns The merged tenant
 */
export function mergeTenant(
  base: ChatTenant,
  overlay: ChatTenantOverlay
): ChatTenant {
  const nodes: Record<string, ChatNode> = { ...base.tree.nodes };
  for (const [id, node] of Object.entries(overlay.nodes ?? {})) {
    if (node === null) delete nodes[id];
    else nodes[id] = node;
  }

  const intents = overlay.intents ?? base.tree.intents;
  const freeText =
    overlay.freeText === undefined ? base.tree.freeText : overlay.freeText;

  const tree: ChatTree = {
    version: base.tree.version,
    roots: overlay.roots ?? base.tree.roots,
    nodes,
    ...(intents ? { intents } : {}),
    ...(freeText ? { freeText } : {}),
  };

  const config =
    base.config || overlay.config
      ? { ...base.config, ...overlay.config }
      : undefined;

  return {
    id: overlay.id,
    namespace: overlay.namespace ?? base.namespace,
    tree,
    ...(config ? { config } : {}),
  };
}
