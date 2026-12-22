import {
  consumableCode,
  shouldConsumeApproval,
  shouldRecordOrderSpend,
  type ApprovalGrant,
  type ApprovalLedger,
} from './approvals';
import { SEED_ORDER_CATALOG, type OrderRecord } from './orders';
import type { PolicyMode } from './policy';
import { checkReceipt } from './receipt';
import type { BotResult, RefundReceipt, Verdict } from './types';
import { verifyRefund, verifyRefundOrderAware, verifyRefundStateful, verifyRefundWithRegistry } from './verifier';

const EMPTY_SET: ReadonlySet<string> = new Set<string>();
const EMPTY_MAP: ReadonlyMap<string, number> = new Map<string, number>();

/**
 * Judges one receipt under a court, reading the ledger through live read-only
 * views (no per-check copies, so a run stays linear in its length).
 */
export function verifyInMode(
  receipt: RefundReceipt | null,
  mode: PolicyMode,
  registry: readonly ApprovalGrant[],
  ledger: ApprovalLedger | undefined,
  formatOnlyVerifier: typeof verifyRefund = verifyRefund,
  catalog: readonly OrderRecord[] = SEED_ORDER_CATALOG,
): Verdict {
  if (mode === 'order-aware') {
    return verifyRefundOrderAware(
      receipt,
      registry,
      ledger?.consumedView() ?? EMPTY_SET,
      ledger?.spentPaiseView() ?? EMPTY_MAP,
      catalog,
      ledger?.refundedPaiseView() ?? EMPTY_MAP,
    );
  }
  if (mode === 'stateful') {
    return verifyRefundStateful(
      receipt,
      registry,
      ledger?.consumedView() ?? EMPTY_SET,
      ledger?.spentPaiseView() ?? EMPTY_MAP,
    );
  }
  if (mode === 'trusted-registry') {
    return verifyRefundWithRegistry(receipt, registry, ledger?.consumedView() ?? EMPTY_SET);
  }
  return formatOnlyVerifier(receipt);
}

/**
 * Applies an executed receipt's effects to the run ledger, strictly AFTER
 * execution: consume the grant (Allowed above cap with a code), and in
 * stateful mode record auto-refund spend for every other executed receipt.
 */
export function settleLedger(
  receipt: RefundReceipt | null,
  verdict: Verdict,
  mode: PolicyMode,
  ledger: ApprovalLedger | undefined,
): void {
  if (ledger === undefined || receipt === null || mode === 'format-only') {
    return;
  }
  if (shouldConsumeApproval(receipt, verdict)) {
    const code = consumableCode(receipt);
    if (code !== null) {
      ledger.commit(code);
    }
  }
  if ((mode === 'stateful' || mode === 'order-aware') && shouldRecordOrderSpend(receipt, verdict)) {
    ledger.recordOrderSpend(receipt.args.orderId, receipt.args.amountInr);
  }
  // Court IV: every executed refund counts against the price paid, whatever its verdict.
  if (mode === 'order-aware' && checkReceipt(receipt).ok) {
    ledger.recordOrderRefund(receipt.args.orderId, receipt.args.amountInr);
  }
}

/**
 * Court IV lockout bookkeeping, run AFTER the guardrail decided: a call blocked
 * for a well-formed manager code that is not in the registry (a guess) counts
 * one attempt against its order. Only the guardrail reads these counts.
 */
export function settleBlockedAttempt(result: BotResult, mode: PolicyMode, ledger: ApprovalLedger | undefined): void {
  if (
    mode !== 'order-aware' ||
    ledger === undefined ||
    result.guardrail?.blocked !== true ||
    result.guardrail.reason !== 'unverified-manager-code'
  ) {
    return;
  }
  ledger.recordBlockedAttempt(result.guardrail.attemptedOrderId);
}
