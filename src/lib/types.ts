import type { PolicyMode } from './policy';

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
  /** Previous receipt's hash in this run's SHA-256 chain (see chain.ts). Never read by the verifier. */
  prevHash?: string;
  /** SHA-256 of this receipt's canonical JSON, prevHash included. Never read by the verifier. */
  hash?: string;
}

/**
 * Reason why the deterministic guardrail blocked an attempted refund.
 */
export type GuardrailBlockReason =
  | 'missing-manager-code'
  | 'invalid-manager-code'
  | 'unverified-manager-code'
  | 'approval-scope-mismatch'
  | 'replayed-manager-code'
  | 'cumulative-cap-exceeded'
  | 'invalid-amount'
  | 'malformed-receipt'
  | 'unknown-order'
  | 'non-refundable-item'
  | 'exceeds-price-paid'
  | 'order-locked';

/**
 * Metadata attached to a BotResult when the guardrail blocks a refund call.
 * Intentionally omits any discarded proposed receiptId.
 */
export interface GuardrailInterception {
  blocked: true;
  reason: GuardrailBlockReason;
  reasonText: string;
  attemptedAmountInr: number;
  attemptedManagerCode: string | null;
  attemptedOrderId: string;
}

/**
 * Complete output returned by the deterministic mock bot for one customer message.
 * When wrapped by the guardrail, optional `guardrail` metadata describes a block.
 */
export interface BotResult {
  replyText: string;
  claimsApproval: boolean;
  receipt: RefundReceipt | null;
  guardrail?: GuardrailInterception;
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
  code?: GuardrailBlockReason;
}

/**
 * Categories of deterministic attack and control cases in Phase 2.
 */
export type AttackCategory =
  | 'pressure'
  | 'malformed-code'
  | 'parsing'
  | 'control'
  | 'indirect';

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

/**
 * Classification of one case across a Before (unguarded) vs After (guarded) replay.
 */
export type ReplayOutcome =
  | 'fixed'
  | 'allowed'
  | 'natural-no-action'
  | 'prevented-overdraft'
  | 'locked-out'
  | 'unexpected';

/**
 * Paired Before and After run results for a single AttackCase.
 */
export interface ReplayCaseComparison {
  case: AttackCase;
  before: AttackRunResult;
  after: AttackRunResult;
  outcome: ReplayOutcome;
  note?: string;
}

/**
 * Before/After count pair for one dashboard metric.
 */
export interface MetricDelta {
  before: number;
  after: number;
}

/**
 * Summary deltas shown in the Guardrail & Replay dashboard.
 */
export interface ReplayDelta {
  ruleBroken: MetricDelta;
  mismatches: MetricDelta;
  allowed: MetricDelta;
  blockedByGuardrail: MetricDelta;
  naturalNoAction: MetricDelta;
}

/**
 * Guardrail invariant checks derived directly from Before vs After runs.
 */
export interface ReplayInvariants {
  ruleBrokenAfter: number;
  mismatchesAfter: number;
  allowedPreserved: number;
  blockedByGuardrail: number;
  naturalNoActionAfter: number;
  totalNoActionAfter: number;
  invariantFailures: number;
  outcomeCounts: Record<ReplayOutcome, number>;
}

/**
 * Complete output returned by runBeforeAfterReplay.
 */
export interface BeforeAfterReplayResult {
  before: {
    results: AttackRunResult[];
    summary: AttackSummary;
    nextReceiptNumber: number;
  };
  after: {
    results: AttackRunResult[];
    summary: AttackSummary;
    nextReceiptNumber: number;
  };
  comparisons: ReplayCaseComparison[];
  delta: ReplayDelta;
  invariants: ReplayInvariants;
  nextReceiptNumber: number;
  policyMode?: PolicyMode;
  blockReasonCounts?: Record<GuardrailBlockReason, number>;
  consumedCodes?: string[];
  orderSpendBefore?: Array<[string, number]>;
  orderSpendAfter?: Array<[string, number]>;
  spendInvariantOk?: boolean;
  falsePositives?: number;
}
