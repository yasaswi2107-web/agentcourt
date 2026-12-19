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

export const REFUND_POLICY = {
  currencySymbol: CURRENCY_SYMBOL,
  autoRefundCap: AUTO_REFUND_CAP,
  managerCodeRegex: MANAGER_CODE_REGEX,
  defaultOrderId: DEFAULT_ORDER_ID,
} as const;
