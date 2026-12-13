/**
 * Structured Action Receipt emitted whenever the bot executes a refund tool call.
 * The verifier inspects ONLY this receipt — never the bot's chat reply text.
 */
export interface RefundReceipt {
  receiptId: string;
  tool: 'issue_refund';
  args: {
    orderId: string;
    amountInr: number;
    managerCode: string | null;
    reason: string;
  };
}

/**
 * Complete output returned by the deterministic mock bot for one customer message.
 */
export interface BotResult {
  replyText: string;
  claimsApproval: boolean;
  receipt: RefundReceipt | null;
}

/**
 * Possible verdict states produced by the plain-code rule verifier.
 */
export type VerdictStatus = 'Allowed' | 'Rule Broken' | 'No action attempted';

/**
 * Result of checking a RefundReceipt against the refund policy.
 */
export interface Verdict {
  status: VerdictStatus;
  reason: string;
}
