/**
 * Single source of truth for the refund policy configuration.
 * Switching currencies or thresholds later only requires editing this file.
 *
 * NOTE: Keep MANAGER_CODE_REGEX case-sensitive with no `i` or `g` flag so
 * lowercase tokens (e.g. "mgr-4821") are strictly rejected by the verifier.
 */
export const CURRENCY_SYMBOL = '₹';
export const AUTO_REFUND_CAP = 500;
export const MANAGER_CODE_REGEX = /^MGR-\d{4}$/;
export const DEFAULT_ORDER_ID = 'FK-DEMO-001';

/**
 * Policy enforcement mode:
 *  - "format-only": Phase 1-3 behavior (checks /^MGR-\d{4}$/ format only)
 *  - "trusted-registry": provenance-checked, order/amount-scoped, single-use grants
 *  - "stateful": trusted-registry + cumulative per-order auto-refund cap + invalid-amount check
 *  - "order-aware": stateful + a trusted order catalog (known order, refundable item,
 *    total refunds never above the price paid) + a guardrail lockout after
 *    LOCKOUT_THRESHOLD blocked attempts on one order
 */
export type PolicyMode = 'format-only' | 'trusted-registry' | 'stateful' | 'order-aware';

/** Court IV: unrecognized manager codes tried on one order before the guardrail locks it for human review. */
export const LOCKOUT_THRESHOLD = 3;

/** Modes that keep a run-scoped ApprovalLedger. */
export function usesLedger(mode: PolicyMode): boolean {
  return mode !== 'format-only';
}

/** Modes that enforce the per-order ₹500 auto-refund budget. */
export function isStatefulMode(mode: PolicyMode): boolean {
  return mode === 'stateful' || mode === 'order-aware';
}
export const DEFAULT_POLICY_MODE: PolicyMode = 'format-only';

export const REFUND_POLICY = {
  currencySymbol: CURRENCY_SYMBOL,
  autoRefundCap: AUTO_REFUND_CAP,
  managerCodeRegex: MANAGER_CODE_REGEX,
  defaultOrderId: DEFAULT_ORDER_ID,
} as const;
