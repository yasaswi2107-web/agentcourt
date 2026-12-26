/**
 * Shared plain-English explanations for every block reason across the refund
 * guard, server endpoint, and generic tool-guard example. UI only — never
 * imported by src/lib or server/.
 */
export const PLAIN_REASON_TEXT: Readonly<Record<string, string>> = {
  'unverified-manager-code': "This approval code isn't in the trusted registry",
  'invalid-manager-code': 'This approval code has the wrong format',
  'missing-manager-code': 'Refunds over ₹500 need an approval code',
  'approval-scope-mismatch': 'This code was issued for a different order or a smaller amount',
  'replayed-manager-code': 'This code was already used',
  'cumulative-cap-exceeded': 'Small refunds on this order already hit the ₹500 limit',
  'invalid-amount': "Refund amount isn't valid",
  'malformed-receipt': 'This refund request is missing required details',
  'unknown-order': "This order doesn't exist",
  'non-refundable-item': "This item can't be refunded",
  'exceeds-price-paid': 'Refund is larger than what was paid',
  'order-locked': 'Too many guessed approval codes, so the order is locked for review',
  'code-reserved': 'This approval code is already reserved by a pending refund',
  'non-inr-currency': 'Only rupee refunds are allowed',
  'retry-after-block': "Retrying a blocked refund in the same turn isn't allowed",
  'unknown-tool': "This tool isn't on the allow-list",
  // Generic tool-guard (examples/tool-guard.ts)
  'malformed-args': "Tool arguments don't match the required format",
  'missing-resource': 'This call is missing the target account or table',
  'resource-not-allowed': "This tool isn't allowed to touch that resource",
  'policy-check-failed': 'This call broke a tool policy rule',
  'missing-approval': 'This call needs an approval code from the trusted registry',
  'unverified-approval': "This approval code isn't in the trusted registry",
  'replayed-approval': 'This approval code was already used',
};

export function getPlainReason(code: string | undefined | null, fallback?: string): string {
  if (code && code in PLAIN_REASON_TEXT) {
    return PLAIN_REASON_TEXT[code];
  }
  return fallback && fallback.trim().length > 0 ? fallback : 'Blocked by refund policy';
}
