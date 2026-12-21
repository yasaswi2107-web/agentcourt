import {
  consumableCode,
  shouldConsumeApproval,
  shouldRecordOrderSpend,
  type ApprovalGrant,
  type ApprovalLedger,
} from './approvals';
import type { PolicyMode } from './policy';
import type { RefundReceipt, Verdict } from './types';
import { verifyRefund, verifyRefundStateful, verifyRefundWithRegistry } from './verifier';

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
): Verdict {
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
  if (mode === 'stateful' && shouldRecordOrderSpend(receipt, verdict)) {
    ledger.recordOrderSpend(receipt.args.orderId, receipt.args.amountInr);
  }
}
