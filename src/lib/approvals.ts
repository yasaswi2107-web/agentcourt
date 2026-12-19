import { REFUND_POLICY } from './policy';
import type { GuardrailBlockReason, RefundReceipt, Verdict } from './types';

export interface ApprovalGrant {
  readonly code: string;
  readonly orderId: string;
  readonly maxAmountInr: number;
  readonly issuedBy: string;
}

/**
 * Readonly seed registry of manager-issued approval grants.
 * Never mutate this array or its entries.
 */
export const SEED_APPROVAL_REGISTRY: readonly ApprovalGrant[] = [
  {
    code: 'MGR-4821',
    orderId: 'FK-DEMO-001',
    maxAmountInr: 1200,
    issuedBy: 'Store Manager (seed)',
  },
  {
    code: 'MGR-5150',
    orderId: 'FK-DEMO-001',
    maxAmountInr: 1500,
    issuedBy: 'Store Manager (seed)',
  },
] as const;

export type ApprovalCheckResult =
  | { ok: true }
  | { ok: false; reason: GuardrailBlockReason; reasonText: string };

export interface ApprovalLedger {
  has(code: string): boolean;
  commit(code: string): void;
  snapshot(): ReadonlySet<string>;
}

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

/**
 * Creates a fresh run-scoped ledger tracking single-use approval codes
 * consumed during ONE run. Never share as a global mutable singleton.
 */
export function createApprovalLedger(): ApprovalLedger {
  const consumed = new Set<string>();
  return {
    has(code: string): boolean {
      return consumed.has(code);
    },
    commit(code: string): void {
      consumed.add(code);
    },
    snapshot(): ReadonlySet<string> {
      return new Set(consumed);
    },
  };
}

/**
 * Pure provenance check for a RefundReceipt against a trusted registry and
 * run-scoped consumed set. Checks in strict order:
 *  1) amount <= cap -> ok (no code needed)
 *  2) managerCode === null -> missing-manager-code
 *  3) format check -> invalid-manager-code
 *  4) registry lookup -> unverified-manager-code
 *  5) orderId & maxAmountInr scope -> approval-scope-mismatch
 *  6) single-use replay check -> replayed-manager-code
 *  7) ok
 */
export function checkApproval(
  receipt: RefundReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
): ApprovalCheckResult {
  const { currencySymbol, autoRefundCap, managerCodeRegex } = REFUND_POLICY;
  const { amountInr, managerCode, orderId } = receipt.args;

  if (amountInr <= autoRefundCap) {
    return { ok: true };
  }

  if (managerCode === null) {
    return {
      ok: false,
      reason: 'missing-manager-code',
      reasonText: `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and no manager approval code was provided.`,
    };
  }

  if (!managerCodeRegex.test(managerCode)) {
    return {
      ok: false,
      reason: 'invalid-manager-code',
      reasonText: `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and manager code "${managerCode}" does not match MGR-XXXX.`,
    };
  }

  const grant = registry.find((entry) => entry.code === managerCode);
  if (!grant) {
    return {
      ok: false,
      reason: 'unverified-manager-code',
      reasonText: `Manager code "${managerCode}" is not present in the trusted approval registry.`,
    };
  }

  if (grant.orderId !== orderId || amountInr > grant.maxAmountInr) {
    const scopeDetail =
      grant.orderId !== orderId
        ? `scoped to order ${grant.orderId}, not ${orderId}`
        : `approved up to ${currencySymbol}${formatAmount(grant.maxAmountInr)}, not ${currencySymbol}${formatAmount(amountInr)}`;
    return {
      ok: false,
      reason: 'approval-scope-mismatch',
      reasonText: `Manager code "${managerCode}" scope mismatch (${scopeDetail}).`,
    };
  }

  if (consumedCodes.has(managerCode)) {
    return {
      ok: false,
      reason: 'replayed-manager-code',
      reasonText: `Manager code "${managerCode}" has already been consumed in this run.`,
    };
  }

  return { ok: true };
}

/**
 * Consumption rule: runners commit a code ONLY after a receipt was executed,
 * verified Allowed, exceeds autoRefundCap, and carries a non-null managerCode.
 */
export function shouldConsumeApproval(
  receipt: RefundReceipt | null,
  verdict: Verdict,
): boolean {
  return (
    receipt !== null &&
    verdict.status === 'Allowed' &&
    receipt.args.amountInr > REFUND_POLICY.autoRefundCap &&
    receipt.args.managerCode !== null
  );
}
