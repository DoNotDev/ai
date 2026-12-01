'use client';
// packages/features/ai/src/useAICost.ts

/**
 * @fileoverview useAICost - Real-time cost tracking hook
 * @description Tracks cumulative AI cost across a conversation session.
 * Uses the app's price table and markup multiplier.
 *
 * @version 0.2.0
 * @since 0.1.0
 * @author AMBROISE PARK Consulting
 */

import { useState, useCallback } from 'react';

import type {
  AICostResult,
  AIModelPricingTable,
  AIUsage,
} from '@donotdev/core';
import { DEFAULT_AI_MARKUP } from '@donotdev/core';

import { calculateCost, mergeCosts, formatCost, EMPTY_COST } from './cost';

// =============================================================================
// Types
// =============================================================================

export interface UseAICostConfig {
  /** The app's price table (USD per 1M tokens); the framework ships none */
  pricing: AIModelPricingTable;
  /** Markup multiplier (default: 4.0) */
  markup?: number;
}

export interface UseAICostReturn {
  /** Cost of last request */
  lastCost: AICostResult | null;
  /** Cumulative session cost */
  sessionCost: AICostResult;
  /** Formatted provider cost (e.g., "$0.0032") */
  formattedCost: string;
  /** Formatted billed cost (e.g., "$0.013") */
  formattedBilledCost: string;
  /** Record usage from a completed request */
  recordUsage: (usage: AIUsage, model: string) => void;
  /** Reset session cost */
  reset: () => void;
}

// =============================================================================
// Hook
// =============================================================================

/**
 * Track cumulative AI cost across a conversation session.
 *
 * @param config - Cost configuration
 * @returns Cost tracking state and actions
 *
 * @example
 * ```typescript
 * const cost = useAICost({
 *   markup: 4.0,
 *   // Example only: the app owns its model ids and keeps their prices current.
 *   pricing: { 'my-model': { promptPer1M: 2, completionPer1M: 10, currency: 'usd' } },
 * });
 * // After each AI response:
 * cost.recordUsage({ promptTokens: 100, completionTokens: 50, totalTokens: 150 }, 'my-model');
 * // Display:
 * console.log(cost.formattedCost);       // "$0.0020"
 * console.log(cost.formattedBilledCost); // "$0.0080"
 * ```
 */
export function useAICost(config: UseAICostConfig): UseAICostReturn {
  const markup = config.markup ?? DEFAULT_AI_MARKUP;
  const { pricing } = config;

  const [lastCost, setLastCost] = useState<AICostResult | null>(null);
  const [sessionCost, setSessionCost] = useState<AICostResult>(EMPTY_COST);

  const recordUsage = useCallback(
    (usage: AIUsage, model: string) => {
      try {
        const cost = calculateCost(usage, model, pricing, markup);
        setLastCost(cost);
        setSessionCost((prev) => mergeCosts(prev, cost));
      } catch (e) {
        // Unknown model - server-side cost tracking is the SSOT
        console.warn(
          '[useAICost] Cost calculation failed for model:',
          model,
          e
        );
      }
    },
    [markup, pricing]
  );

  const reset = useCallback(() => {
    setLastCost(null);
    setSessionCost(EMPTY_COST);
  }, []);

  return {
    lastCost,
    sessionCost,
    formattedCost: formatCost(sessionCost.providerCost),
    formattedBilledCost: formatCost(sessionCost.billedCost),
    recordUsage,
    reset,
  };
}
