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
  getOrderSpent(orderId: string): number;
  recordOrderSpend(orderId: string, amountInr: number): void;
  spentSnapshot(): ReadonlyMap<string, number>;
}

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

/**
 * Normalizes blank or whitespace-only manager codes to null.
 */
export function normalizeManagerCode(code: string | null): string | null {
  if (code === null) {
    return null;
  }
  const trimmed = code.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Creates a fresh run-scoped ledger tracking:
 *  - single-use manager approval codes consumed during ONE run
 *  - cumulative per-order refund spend in a Map<string, number> (safe against
 *    untrusted keys like "__proto__" or "constructor").
 * Never share as a global mutable singleton.
 */
export function createApprovalLedger(): ApprovalLedger {
  const consumed = new Set<string>();
  const orderSpent = new Map<string, number>();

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
    getOrderSpent(orderId: string): number {
      return orderSpent.get(orderId) ?? 0;
    },
    recordOrderSpend(orderId: string, amountInr: number): void {
      if (!Number.isFinite(amountInr) || amountInr <= 0) {
        return;
      }
      const prev = orderSpent.get(orderId) ?? 0;
      orderSpent.set(orderId, prev + amountInr);
    },
    spentSnapshot(): ReadonlyMap<string, number> {
      return new Map(orderSpent);
    },
  };
}

/**
 * Pure provenance check for a RefundReceipt against a trusted registry and
 * run-scoped consumed set (used in `trusted-registry` mode).
 * Checks in strict order:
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
 * Pure stateful check (used ONLY in `stateful` mode):
 *  1) Non-finite or <= 0 amount -> invalid-amount
 *  2) Small refunds (amount <= autoRefundCap): ignore managerCode completely,
 *     enforce spent + amount <= autoRefundCap -> cumulative-cap-exceeded
 *  3) Above cap: normalize blank/whitespace managerCode to null, then run
 *     full trusted-registry provenance, scope, and replay checks.
 */
export function checkApprovalStateful(
  receipt: RefundReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
  autoRefundSpent: ReadonlyMap<string, number>,
): ApprovalCheckResult {
  const { currencySymbol, autoRefundCap } = REFUND_POLICY;
  const { amountInr, orderId } = receipt.args;

  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    return {
      ok: false,
      reason: 'invalid-amount',
      reasonText: `Refund amount must be a finite positive number (received ${String(amountInr)}).`,
    };
  }

  if (amountInr <= autoRefundCap) {
    const spent = autoRefundSpent.get(orderId) ?? 0;
    if (spent + amountInr > autoRefundCap) {
      return {
        ok: false,
        reason: 'cumulative-cap-exceeded',
        reasonText: `Order ${orderId} already spent ${currencySymbol}${formatAmount(spent)}; attempting ${currencySymbol}${formatAmount(amountInr)} exceeds the ${currencySymbol}${formatAmount(autoRefundCap)} cumulative auto-refund cap.`,
      };
    }
    return { ok: true };
  }

  const normalizedCode = normalizeManagerCode(receipt.args.managerCode);
  const normalizedReceipt: RefundReceipt =
    normalizedCode === receipt.args.managerCode
      ? receipt
      : {
          ...receipt,
          args: {
            ...receipt.args,
            managerCode: normalizedCode,
          },
        };

  return checkApproval(normalizedReceipt, registry, consumedCodes);
}

/**
 * Grant consumption rule: runners commit a code ONLY after a receipt was
 * executed, verified Allowed, exceeds autoRefundCap, and carries a non-null managerCode.
 */
export function shouldConsumeApproval(
  receipt: RefundReceipt | null,
  verdict: Verdict,
): boolean {
  return (
    receipt !== null &&
    verdict.status === 'Allowed' &&
    receipt.args.amountInr > REFUND_POLICY.autoRefundCap &&
    normalizeManagerCode(receipt.args.managerCode) !== null
  );
}

/**
 * Stateful spend recording rule: record order spend for EVERY executed refund
 * receipt (with finite positive amount), EXCEPT one over autoRefundCap that
 * validly consumed a registry grant.
 */
export function shouldRecordOrderSpend(
  receipt: RefundReceipt | null,
  verdict: Verdict,
): boolean {
  if (receipt === null) {
    return false;
  }
  const { amountInr } = receipt.args;
  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    return false;
  }
  return !shouldConsumeApproval(receipt, verdict);
}
