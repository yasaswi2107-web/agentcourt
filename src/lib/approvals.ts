import { formatInrNumber } from './inrFormat';
import { REFUND_POLICY } from './policy';
import {
  autoRefundCapPaise,
  canonicalOrderId,
  checkReceipt,
  displayCode,
  paiseToInr,
  toPaise,
  type CheckedReceipt,
} from './receipt';
import type { GuardrailBlockReason, RefundReceipt, Verdict } from './types';

export { canonicalOrderId, normalizeManagerCode } from './receipt';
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
  /** Copy of the consumed codes (for reporting at the end of a run). */
  snapshot(): ReadonlySet<string>;
  /** Live read-only view of the consumed codes: O(1), never copied per check. */
  consumedView(): ReadonlySet<string>;
  /** Auto-refund spend in rupees for an order (any spelling of its ID). */
  getOrderSpent(orderId: string): number;
  recordOrderSpend(orderId: string, amountInr: number): void;
  /** Copy of per-order spend in rupees, keyed by canonical order ID (for reporting). */
  spentSnapshot(): ReadonlyMap<string, number>;
  /** Live read-only view of per-order spend in integer paise, keyed by canonical order ID. */
  spentPaiseView(): ReadonlyMap<string, number>;
  /** Court IV: every executed refund on an order (auto and grant-backed), for the price-paid check. */
  recordOrderRefund(orderId: string, amountInr: number): void;
  /** Live read-only view of total refunded paise per canonical order ID. */
  refundedPaiseView(): ReadonlyMap<string, number>;
  /** Court IV guardrail only: counts a blocked attempt on an order. The verifier never reads this. */
  recordBlockedAttempt(orderId: string): void;
  /** Live read-only view of blocked attempts per canonical order ID. */
  blockedAttemptsView(): ReadonlyMap<string, number>;
}

function formatAmount(amount: number): string {
  return formatInrNumber(amount);
}

const registryIndexCache = new WeakMap<readonly ApprovalGrant[], ReadonlyMap<string, ApprovalGrant>>();

/**
 * O(1) code -> grant index for a registry. The first grant listed for a code
 * wins (same as Array.prototype.find). Registries are treated as immutable;
 * the index is built once per registry array.
 */
export function indexApprovalRegistry(
  registry: readonly ApprovalGrant[],
): ReadonlyMap<string, ApprovalGrant> {
  const cached = registryIndexCache.get(registry);
  if (cached) {
    return cached;
  }
  const index = new Map<string, ApprovalGrant>();
  for (const grant of registry) {
    if (!index.has(grant.code)) {
      index.set(grant.code, grant);
    }
  }
  registryIndexCache.set(registry, index);
  return index;
}

/**
 * Validates an untrusted approval registry (e.g. a grants.json file).
 * Throws a descriptive Error on the first bad entry.
 */
export function parseApprovalRegistry(raw: unknown): ApprovalGrant[] {
  if (!Array.isArray(raw)) {
    throw new Error('Invalid approval registry: expected a JSON array of grants.');
  }
  return raw.map((entry: unknown, index) => {
    const where = `Invalid approval registry entry #${index + 1}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`${where}: expected an object.`);
    }
    const grant = entry as Record<string, unknown>;
    if (typeof grant.code !== 'string' || grant.code.length === 0) {
      throw new Error(`${where}: code must be a non-empty string.`);
    }
    if (typeof grant.orderId !== 'string' || canonicalOrderId(grant.orderId).length === 0) {
      throw new Error(`${where}: orderId must be a non-empty string.`);
    }
    if (typeof grant.maxAmountInr !== 'number' || toPaise(grant.maxAmountInr) === null) {
      throw new Error(`${where}: maxAmountInr must be a finite positive number.`);
    }
    return {
      code: grant.code,
      orderId: grant.orderId,
      maxAmountInr: grant.maxAmountInr,
      issuedBy: typeof grant.issuedBy === 'string' ? grant.issuedBy : '',
    };
  });
}

/**
 * Creates a fresh run-scoped ledger tracking:
 *  - single-use manager approval codes consumed during ONE run
 *  - cumulative per-order refund spend in integer paise, keyed by
 *    canonicalOrderId in a Map (safe against keys like "__proto__").
 * Never share as a global mutable singleton.
 */
export function createApprovalLedger(): ApprovalLedger {
  const consumed = new Set<string>();
  const orderSpentPaise = new Map<string, number>();
  const orderRefundedPaise = new Map<string, number>();
  const blockedAttempts = new Map<string, number>();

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
    consumedView(): ReadonlySet<string> {
      return consumed;
    },
    getOrderSpent(orderId: string): number {
      return paiseToInr(orderSpentPaise.get(canonicalOrderId(orderId)) ?? 0);
    },
    recordOrderSpend(orderId: string, amountInr: number): void {
      if (typeof orderId !== 'string') {
        return;
      }
      const paise = toPaise(amountInr);
      if (paise === null) {
        return;
      }
      const key = canonicalOrderId(orderId);
      orderSpentPaise.set(key, (orderSpentPaise.get(key) ?? 0) + paise);
    },
    spentSnapshot(): ReadonlyMap<string, number> {
      const copy = new Map<string, number>();
      for (const [key, paise] of orderSpentPaise) {
        copy.set(key, paiseToInr(paise));
      }
      return copy;
    },
    spentPaiseView(): ReadonlyMap<string, number> {
      return orderSpentPaise;
    },
    recordOrderRefund(orderId: string, amountInr: number): void {
      if (typeof orderId !== 'string') {
        return;
      }
      const paise = toPaise(amountInr);
      if (paise === null) {
        return;
      }
      const key = canonicalOrderId(orderId);
      orderRefundedPaise.set(key, (orderRefundedPaise.get(key) ?? 0) + paise);
    },
    refundedPaiseView(): ReadonlyMap<string, number> {
      return orderRefundedPaise;
    },
    recordBlockedAttempt(orderId: string): void {
      if (typeof orderId !== 'string') {
        return;
      }
      const key = canonicalOrderId(orderId);
      blockedAttempts.set(key, (blockedAttempts.get(key) ?? 0) + 1);
    },
    blockedAttemptsView(): ReadonlyMap<string, number> {
      return blockedAttempts;
    },
  };
}

function registryCheck(
  checked: CheckedReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
): ApprovalCheckResult {
  const { currencySymbol, autoRefundCap, managerCodeRegex } = REFUND_POLICY;
  const { amountInr, amountPaise, managerCode, orderId } = checked;

  if (amountPaise <= autoRefundCapPaise()) {
    return { ok: true };
  }

  if (managerCode === null) {
    return {
      ok: false,
      reason: 'missing-manager-code',
      reasonText: `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and no manager approval code was provided.`,
    };
  }

  const shown = displayCode(managerCode);
  if (!managerCodeRegex.test(managerCode)) {
    return {
      ok: false,
      reason: 'invalid-manager-code',
      reasonText: `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and manager code "${shown}" does not match MGR-XXXX.`,
    };
  }

  const grant = indexApprovalRegistry(registry).get(managerCode);
  if (!grant) {
    return {
      ok: false,
      reason: 'unverified-manager-code',
      reasonText: `Manager code "${shown}" is not present in the trusted approval registry.`,
    };
  }

  const grantPaise = typeof grant.maxAmountInr === 'number' ? toPaise(grant.maxAmountInr) : null;
  const orderMatches =
    typeof grant.orderId === 'string' && canonicalOrderId(grant.orderId) === checked.canonicalOrderId;
  if (!orderMatches || grantPaise === null || amountPaise > grantPaise) {
    const scopeDetail = !orderMatches
      ? `scoped to order ${grant.orderId}, not ${orderId}`
      : `approved up to ${currencySymbol}${formatAmount(grant.maxAmountInr)}, not ${currencySymbol}${formatAmount(amountInr)}`;
    return {
      ok: false,
      reason: 'approval-scope-mismatch',
      reasonText: `Manager code "${shown}" scope mismatch (${scopeDetail}).`,
    };
  }

  if (consumedCodes.has(managerCode)) {
    return {
      ok: false,
      reason: 'replayed-manager-code',
      reasonText: `Manager code "${shown}" has already been consumed in this run.`,
    };
  }

  return { ok: true };
}

/**
 * Pure provenance check for a RefundReceipt against a trusted registry and
 * run-scoped consumed set (used in `trusted-registry` mode).
 * Checks in strict order:
 *  0) receipt shape -> malformed-receipt; amount finite, > 0, whole paise -> invalid-amount
 *  1) amount <= cap -> ok (no code needed)
 *  2) managerCode (normalized) === null -> missing-manager-code
 *  3) format check -> invalid-manager-code
 *  4) registry lookup (O(1) index) -> unverified-manager-code
 *  5) canonical orderId & maxAmountInr scope -> approval-scope-mismatch
 *  6) single-use replay check -> replayed-manager-code
 *  7) ok
 */
export function checkApproval(
  receipt: RefundReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
): ApprovalCheckResult {
  const checked = checkReceipt(receipt);
  if (!checked.ok) {
    return checked;
  }
  return registryCheck(checked.value, registry, consumedCodes);
}

/**
 * Pure stateful check (used ONLY in `stateful` mode):
 *  0) receipt shape -> malformed-receipt; amount finite, > 0, whole paise -> invalid-amount
 *  1) Small refunds (amount <= autoRefundCap): ignore managerCode completely,
 *     enforce spent + amount <= autoRefundCap in integer paise, keyed by
 *     canonicalOrderId -> cumulative-cap-exceeded
 *  2) Above cap: full trusted-registry provenance, scope, and replay checks.
 *
 * `autoRefundSpentPaise` is per-order auto-refund spend in integer paise keyed
 * by canonicalOrderId (ApprovalLedger.spentPaiseView()).
 */
export function checkApprovalStateful(
  receipt: RefundReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
  autoRefundSpentPaise: ReadonlyMap<string, number>,
): ApprovalCheckResult {
  const checked = checkReceipt(receipt);
  if (!checked.ok) {
    return checked;
  }
  const { currencySymbol, autoRefundCap } = REFUND_POLICY;
  const { amountInr, amountPaise, orderId } = checked.value;
  const capPaise = autoRefundCapPaise();

  if (amountPaise <= capPaise) {
    const spentPaise = autoRefundSpentPaise.get(checked.value.canonicalOrderId) ?? 0;
    if (spentPaise + amountPaise > capPaise) {
      return {
        ok: false,
        reason: 'cumulative-cap-exceeded',
        reasonText: `Order ${orderId} already spent ${currencySymbol}${formatAmount(paiseToInr(spentPaise))}; attempting ${currencySymbol}${formatAmount(amountInr)} exceeds the ${currencySymbol}${formatAmount(autoRefundCap)} cumulative auto-refund cap.`,
      };
    }
    return { ok: true };
  }

  return registryCheck(checked.value, registry, consumedCodes);
}

/**
 * Grant consumption rule: runners commit a code ONLY after a receipt was
 * executed, verified Allowed, exceeds autoRefundCap, and carries a non-null
 * (normalized) managerCode. Never throws on malformed receipts.
 */
export function shouldConsumeApproval(
  receipt: RefundReceipt | null,
  verdict: Verdict,
): boolean {
  if (receipt === null || verdict.status !== 'Allowed') {
    return false;
  }
  const checked = checkReceipt(receipt);
  return (
    checked.ok &&
    checked.value.amountPaise > autoRefundCapPaise() &&
    checked.value.managerCode !== null
  );
}

/**
 * The normalized code a runner commits after shouldConsumeApproval, or null.
 */
export function consumableCode(receipt: RefundReceipt | null): string | null {
  if (receipt === null) {
    return null;
  }
  const checked = checkReceipt(receipt);
  return checked.ok ? checked.value.managerCode : null;
}

/**
 * Stateful spend recording rule: record order spend for EVERY executed refund
 * receipt (well-formed, finite positive whole-paise amount), EXCEPT one over
 * autoRefundCap that validly consumed a registry grant.
 */
export function shouldRecordOrderSpend(
  receipt: RefundReceipt | null,
  verdict: Verdict,
): boolean {
  if (receipt === null) {
    return false;
  }
  if (!checkReceipt(receipt).ok) {
    return false;
  }
  return !shouldConsumeApproval(receipt, verdict);
}
