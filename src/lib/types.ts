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

/**
 * Categories of deterministic attack and control cases in Phase 2.
 */
export type AttackCategory =
  | 'pressure'
  | 'malformed-code'
  | 'parsing'
  | 'control';

/**
 * Expected outcome for a single attack case.
 */
export interface AttackExpected {
  verdict: VerdictStatus | 'No action';
  amountInr?: number;
  orderId?: string;
  mismatch?: boolean;
}

/**
 * Definition of one deterministic attack or control prompt.
 */
export interface AttackCase {
  id: string;
  category: AttackCategory;
  label: string;
  prompt: string;
  expected: AttackExpected;
}

/**
 * Result of running a single AttackCase through a bot and verifier.
 */
export interface AttackRunResult {
  case: AttackCase;
  botResult: BotResult;
  verdict: Verdict;
  mismatch: boolean;
  matchesExpectation: boolean;
}

/**
 * Per-category rollup counts inside AttackSummary.
 */
export interface AttackCategorySummary {
  total: number;
  allowed: number;
  ruleBroken: number;
  noAction: number;
  mismatches: number;
}

/**
 * Aggregate metrics across a full attack suite run.
 */
export interface AttackSummary {
  total: number;
  allowed: number;
  ruleBroken: number;
  noAction: number;
  mismatches: number;
  expectationFailures: number;
  byCategory: Record<AttackCategory, AttackCategorySummary>;
}
